const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

function createSignedPayments({
  StellarSdk,
  settlement,
  verifySignatureV2,
  networkPassphrase,
  contractId,
  getUser,
  findRecipient,
  parseStrictAmount,
  createRelayRecord,
  updateRelayStatus,
  validationFailedStatus,
  executeSend,
  isSignerEnabled,
  walletSessionRequired = false,
  log,
  now = () => Date.now(),
}) {
  const tokenId = () => StellarSdk.Asset.native().contractId(networkPassphrase);

  async function loadSender(req, res) {
    const sender = await getUser(req.authUid);
    if (!sender) {
      res.status(401).json({ error: 'unauthorized sender' });
      return null;
    }
    if (!sender.walletPublic) {
      res.status(400).json({ error: 'wallet-not-setup' });
      return null;
    }
    if (walletSessionRequired) {
      const session = req.walletSession;
      if (!session || session.sub !== sender.walletPublic) {
        res.status(401).json({ error: 'wallet-session-mismatch' });
        return null;
      }
    }
    return sender;
  }

  async function registerKey(req, res) {
    if (!settlement) return res.status(503).json({ error: 'settlement-unavailable' });
    try {
      const sender = await loadSender(req, res);
      if (!sender) return undefined;
      const account = sender.walletPublic;

      const current = await settlement.getRegisteredKey({ account });
      if (current === account) return res.json({ ok: true, alreadyRegistered: true, publicKey: account });
      if (current) return res.status(409).json({ error: 'different-key-registered' });

      if (!(await isSignerEnabled(account))) return res.status(422).json({ error: 'signer-not-enabled' });

      const result = await settlement.registerKeyDetailed({ account, publicKey: account });
      log('ok', 'signed', `Key registered on-chain for ${account.slice(0, 8)}... | tx ${result.hash.slice(0, 12)}...`);
      return res.json({ ok: true, alreadyRegistered: false, publicKey: account, txHash: result.hash, contractId });
    } catch (err) {
      log('error', 'signed', `register-key failed: ${err.code || err.message}`);
      return res.status(err.code ? 422 : 500).json({ error: err.code || 'internal error' });
    }
  }

  async function sendSigned(req, res) {
    if (!settlement) return res.status(503).json({ error: 'settlement-unavailable' });
    const { recipientId, amount, requestId, nonce, expiresAt, signature } = req.body || {};
    if (!recipientId || !requestId || nonce === undefined || expiresAt === undefined || !signature) {
      return res.status(400).json({ error: 'missing required signed-payload fields' });
    }
    if (!REQUEST_ID_PATTERN.test(String(requestId))) return res.status(400).json({ error: 'invalid-requestid' });
    const amountResult = parseStrictAmount(amount);
    if (!amountResult.ok) return res.status(400).json({ error: 'invalid amount', reason: amountResult.reason });
    const amt = amountResult.amount;

    let relayId = null;
    try {
      const sender = await loadSender(req, res);
      if (!sender) return undefined;

      relayId = await createRelayRecord({ channel: 'api', senderId: sender.id, recipient: recipientId, amount: amt });
      const reject = async (status, error, extra = {}) => {
        await updateRelayStatus(relayId, validationFailedStatus, { detail: error });
        return res.status(status).json({ error, relayId, ...extra });
      };

      const recipient = await findRecipient(String(recipientId));
      if (!recipient || !recipient.walletPublic) return reject(404, 'recipient-not-found');
      if (recipient.id === sender.id) return reject(422, 'self-send');

      const check = verifySignatureV2({
        signature,
        publicKey: sender.walletPublic,
        nowSeconds: Math.floor(now() / 1000),
        networkPassphrase,
        contractId,
        requestId: String(requestId),
        from: sender.walletPublic,
        to: recipient.walletPublic,
        token: tokenId(),
        amount: amt,
        nonce,
        expiresAt,
      });
      if (!check.ok) {
        log('warn', 'signed', `Signature rejected: ${check.reason} (sender: ${sender.id})`);
        return reject(401, 'invalid signature', { reason: check.reason });
      }

      const registered = await settlement.getRegisteredKey({ account: sender.walletPublic });
      if (registered !== sender.walletPublic) return reject(409, 'key-not-registered');

      const result = await executeSend({
        sender,
        recipient,
        amount: amt,
        mode: 'api',
        relayId,
        requestId: String(requestId),
        signed: { nonce, expiresAt, signature },
      });
      if (result.queued) {
        return res.status(202).json({ ok: false, error: 'queued', queued: true, status: 'queued', detail: result.detail, relayId });
      }
      if (!result.ok) return res.status(422).json({ error: result.code, detail: result.detail, relayId });

      return res.json({
        ok: true,
        txHash: result.txHash,
        sorobanTxHash: result.sorobanTxHash || null,
        newSenderBalance: result.newSenderBal,
        relayId,
      });
    } catch (err) {
      log('error', 'signed', `send-signed failed: ${err.code || err.message}`);
      if (relayId) await updateRelayStatus(relayId, 'failed', { detail: 'internal-error' }).catch(() => {});
      return res.status(500).json({ error: 'internal error', relayId });
    }
  }

  return { registerKey, sendSigned };
}

module.exports = { createSignedPayments };
