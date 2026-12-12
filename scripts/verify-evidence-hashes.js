const fs = require('fs');
const path = require('path');

const HORIZON = process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org';
const files = process.argv.slice(2);
if (!files.length) {
  files.push(path.join(__dirname, '..', 'docs', 'week3-evidence.md'));
}

const hashes = new Map();
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const re = /\/tx\/([0-9a-f]{64})/g;
  let m;
  while ((m = re.exec(text))) hashes.set(m[1], path.basename(file));
}

(async () => {
  let bad = 0;
  for (const [hash] of hashes) {
    try {
      const res = await fetch(`${HORIZON}/transactions/${hash}`);
      if (res.status === 404) {
        bad++;
        console.log(`NOT FOUND  ${hash}`);
        continue;
      }
      const tx = await res.json();
      const status = tx.successful ? 'success' : 'FAILED';
      if (!tx.successful) bad++;
      console.log(`${status.padEnd(9)}  ${hash}  ledger ${tx.ledger}  ${tx.created_at}`);
    } catch (err) {
      bad++;
      console.log(`ERROR      ${hash}  ${err.message}`);
    }
  }
  console.log(`\n${hashes.size} hashes checked, ${bad} problem(s)`);
  process.exit(bad ? 1 : 0);
})();
