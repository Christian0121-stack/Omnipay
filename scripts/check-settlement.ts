import { Client, networks } from '../bindings/omnipay-settlement/src/index';

const requestId = process.argv[2];

if (!requestId) {
  console.error('Usage: npx tsx scripts/check-settlement.ts <request_id>');
  process.exit(1);
}

const contractId = process.env.SOROBAN_V2_CONTRACT_ID || networks.testnet.contractId;
const rpcUrl = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';

const client = new Client({
  ...networks.testnet,
  contractId,
  rpcUrl,
});

function formatXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / 10000000n;
  const frac = (abs % 10000000n).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

async function main() {
  const version = (await client.version()).result;
  const settled = (await client.is_settled({ request_id: requestId })).result;

  console.log(`Contract   ${contractId} (v${version})`);
  console.log(`Request ID ${requestId}`);
  console.log(`Recorded   ${settled ? 'yes' : 'no'}`);

  if (!settled) return;

  const record = (await client.get({ request_id: requestId })).result;
  if (!record) return;

  console.log(`From       ${record.from}`);
  console.log(`To         ${record.to}`);
  console.log(`Amount     ${formatXlm(BigInt(record.amount))} XLM`);
  console.log(`Recorded   ${new Date(Number(record.recorded_at) * 1000).toISOString()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
