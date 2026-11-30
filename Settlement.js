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

function createSettlement({
  StellarSdk,
  getServer,
  contractId,
  networkPassphrase,
  getSigner,
  delay,
  settleFunction = 'settle',
  pollAttempts = 30,
  pollIntervalMs = 1000,
  sendAttempts = 3,
  retryDelayMs = 1500,
}) {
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

  async function settleAtomic({ requestId, from, to, amount }) {
    const server = getServer();
    const sourceAccount = await server.getAccount(from);
    const contract = new StellarSdk.Contract(contractId);
    const tokenId = StellarSdk.Asset.native().contractId(networkPassphrase);

    const tx = new StellarSdk.TransactionBuilder(sourceAccount, {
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

    let prepared;
    try {
      prepared = await server.prepareTransaction(tx);
    } catch (err) {
      const code = contractErrorCode(err.message);
      if (code) throw fail(code, err.message);
      throw err;
    }
    prepared.sign(getSigner());

    let submission = await server.sendTransaction(prepared);
    for (let attempt = 1; submission.status === 'TRY_AGAIN_LATER' && attempt < sendAttempts; attempt += 1) {
      await wait(retryDelayMs * attempt);
      submission = await server.sendTransaction(prepared);
    }
    if (submission.status === 'ERROR' || submission.status === 'TRY_AGAIN_LATER') {
      throw fail(`submit-${String(submission.status).toLowerCase().replace(/_/g, '-')}`, `soroban-submit-${String(submission.status).toLowerCase()}`);
    }

    await waitForConfirmation(server, submission.hash);
    return submission.hash;
  }

  return { settleAtomic };
}

module.exports = { createSettlement, contractErrorCode, amountToStroops, CONTRACT_ERRORS };
