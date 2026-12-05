const CONTRACT_ERRORS = {
  1: 'invalid-amount',
  2: 'already-settled',
  3: 'self-send',
  4: 'contract-paused',
  5: 'over-cap',
  6: 'not-admin',
  7: 'not-initialized',
  8: 'already-initialized',
};

function contractErrorCode(message) {
  const match = /Error\(Contract, #(\d+)\)/.exec(String(message || ''));
  if (!match) return null;
  return CONTRACT_ERRORS[match[1]] || `contract-error-${match[1]}`;
}

function amountToStroops(amount) {
  const [whole, fraction] = Number(amount).toFixed(7).split('.');
  return BigInt(whole + fraction);
}

function readResources(simulation) {
  try {
    const holder = simulation && simulation.transactionData;
    const data = holder && typeof holder.build === 'function' ? holder.build() : null;
    if (!data) return null;
    const resources = typeof data.resources === 'function' ? data.resources() : data.resources;
    if (!resources) return null;
    const pick = (name) => (typeof resources[name] === 'function' ? resources[name]() : resources[name]);
    const readBytes = pick('diskReadBytes') !== undefined ? pick('diskReadBytes') : pick('readBytes');
    const cpuInstructions = Number(pick('instructions'));
    const writeBytes = Number(pick('writeBytes'));
    if (!Number.isFinite(cpuInstructions) || !Number.isFinite(writeBytes) || !Number.isFinite(Number(readBytes))) return null;
    const result = { cpuInstructions, readBytes: Number(readBytes), writeBytes };
    const cost = simulation.cost;
    if (cost && cost.memBytes !== undefined) result.memoryBytes = Number(cost.memBytes);
    return result;
  } catch (err) {
    return null;
  }
}

function formatStroops(stroops) {
  const whole = stroops / 10000000n;
  const fraction = String(stroops % 10000000n).padStart(7, '0');
  return `${whole}.${fraction}`;
}

function createSettlement({
  StellarSdk,
  getServer,
  contractId,
  networkPassphrase,
  getSigner,
  getFeeBumpSigner,
  delay,
  settleFunction = 'settle',
  pollAttempts = 30,
  pollIntervalMs = 1000,
  sendAttempts = 3,
  retryDelayMs = 1500,
  feeBumpBaseFee = '1000',
  feeCapStroops = null,
}) {
  const feeCap = feeCapStroops !== null && feeCapStroops !== undefined && String(feeCapStroops) !== '' ? BigInt(feeCapStroops) : null;
  const wait = delay || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  function fail(code, message, extra = {}) {
    const err = new Error(message || code);
    err.code = code;
    Object.assign(err, extra);
    return err;
  }

  async function waitForConfirmation(server, hash) {
    for (let attempt = 1; attempt <= pollAttempts; attempt += 1) {
      const result = await server.getTransaction(hash);
      if (result.status === 'SUCCESS') return result;
      if (result.status === 'FAILED') throw fail('transaction-failed', 'soroban-transaction-failed', { txHash: hash });
      await wait(pollIntervalMs);
    }
    throw fail('confirmation-timeout', 'soroban-confirmation-timeout', { txHash: hash });
  }

  async function buildSettleTx({ requestId, from, to, amount }) {
    const server = getServer();
    const sourceAccount = await server.getAccount(from);
    const contract = new StellarSdk.Contract(contractId);
    const tokenId = StellarSdk.Asset.native().contractId(networkPassphrase);

    return new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase,
    })
      .addOperation(
        contract.call(
          settleFunction,
          StellarSdk.nativeToScVal(String(requestId), { type: 'string' }),
          new StellarSdk.Address(from).toScVal(),
          new StellarSdk.Address(to).toScVal(),
          new StellarSdk.Address(tokenId).toScVal(),
          StellarSdk.nativeToScVal(amountToStroops(amount), { type: 'i128' })
        )
      )
      .setTimeout(60)
      .build();
  }

  function activeFeeSigner() {
    return typeof getFeeBumpSigner === 'function' ? getFeeBumpSigner() || null : null;
  }

  async function submit(server, envelope) {
    let submission = await server.sendTransaction(envelope);
    for (let attempt = 1; submission.status === 'TRY_AGAIN_LATER' && attempt < sendAttempts; attempt += 1) {
      await wait(retryDelayMs * attempt);
      submission = await server.sendTransaction(envelope);
    }
    return submission;
  }

  async function settleAtomicDetailed({ requestId, from, to, amount }) {
    const server = getServer();
    const tx = await buildSettleTx({ requestId, from, to, amount });

    let prepared;
    try {
      prepared = await server.prepareTransaction(tx);
    } catch (err) {
      const code = contractErrorCode(err.message);
      if (code) throw fail(code, err.message);
      throw err;
    }
    const feeStroops = String(prepared.fee);
    if (feeCap !== null && BigInt(feeStroops) > feeCap) {
      throw fail('fee-cap-exceeded', `estimated fee ${feeStroops} stroops is above the cap of ${feeCap} stroops`);
    }
    prepared.sign(getSigner());

    const feeSigner = activeFeeSigner();
    let feeBumped = false;
    let submission;
    if (feeSigner) {
      const bumped = StellarSdk.TransactionBuilder.buildFeeBumpTransaction(
        feeSigner,
        String(feeBumpBaseFee),
        prepared,
        networkPassphrase
      );
      bumped.sign(feeSigner);
      submission = await submit(server, bumped);
      feeBumped = submission.status !== 'ERROR';
      if (submission.status === 'ERROR') submission = await submit(server, prepared);
    } else {
      submission = await submit(server, prepared);
    }
    if (submission.status === 'ERROR' || submission.status === 'TRY_AGAIN_LATER') {
      throw fail(`submit-${String(submission.status).toLowerCase().replace(/_/g, '-')}`, `soroban-submit-${String(submission.status).toLowerCase()}`);
    }

    await waitForConfirmation(server, submission.hash);
    return { hash: submission.hash, feeBumped, feeStroops };
  }

  async function settleAtomic(args) {
    const result = await settleAtomicDetailed(args);
    return result.hash;
  }

  async function preview({ requestId, from, to, amount }) {
    const server = getServer();
    const tx = await buildSettleTx({ requestId, from, to, amount });
    const simulation = await server.simulateTransaction(tx);
    const sponsored = Boolean(activeFeeSigner());
    if (simulation.error) {
      return {
        ok: false,
        code: contractErrorCode(simulation.error) || 'simulation-failed',
        detail: String(simulation.error).slice(0, 200),
        sponsored,
      };
    }
    const stroops = BigInt(StellarSdk.BASE_FEE) + BigInt(simulation.minResourceFee || 0);
    return {
      ok: true,
      code: null,
      estimatedFeeStroops: stroops.toString(),
      estimatedFeeXlm: formatStroops(stroops),
      sponsored,
      resources: readResources(simulation),
      feeCapStroops: feeCap === null ? null : feeCap.toString(),
      exceedsFeeCap: feeCap !== null && stroops > feeCap,
    };
  }

  return { settleAtomic, settleAtomicDetailed, preview };
}

module.exports = { createSettlement, contractErrorCode, amountToStroops, CONTRACT_ERRORS };
