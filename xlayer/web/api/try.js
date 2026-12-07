import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const rpc = 'https://rpc.xlayer.tech';
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } };
const vault = '0x5E920366b900d268523ff493Bc978d7Bc309081d';
const payees = { trusted: '0x42e0745bA867676a8B036770871E9eE6713495EB', unknown: '0x000000000000000000000000000000000000dEaD' };
const abi = parseAbi(['function preview(address,uint256) view returns (uint8 flags,bool circuitAllows,bool mirrorAllows)', 'function remainingBudget() view returns (uint256)', 'function balance() view returns (uint256)', 'function spend(address,uint256)']);
const publicClient = createPublicClient({ chain, transport: http(rpc, { timeout: 10000 }) });
const deniedNames = ['trusted payee', 'reviewed payee', 'under trusted cap', 'under reviewed cap', 'within 24h budget', 'vault active'];
const hitsByIp = new Map();
const globalHits = [];
let sendQueue = Promise.resolve();

function json(res, code, body) { res.status(code).setHeader('Cache-Control', 'no-store').json(body); }
function prune(now) {
  while (globalHits.length && globalHits[0] <= now - 3600000) globalHits.shift();
  for (const [ip, hits] of hitsByIp) { const recent = hits.filter((at) => at > now - 600000); if (recent.length) hitsByIp.set(ip, recent); else hitsByIp.delete(ip); }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST to try a payment.' });
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : req.body;
  const payee = body && Object.hasOwn(payees, body.payee) ? payees[body.payee] : undefined;
  const raw = body?.amount;
  if (!payee || typeof raw !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(raw)) return json(res, 400, { error: 'Choose a listed payee and an amount with at most 6 decimals.' });
  const amount = parseEther(raw);
  if (amount <= 0n || amount > parseEther('0.005')) return json(res, 400, { error: 'Amount must be above 0 and at most 0.005 OKB.' });

  const now = Date.now(); prune(now);
  const ip = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const ipHits = hitsByIp.get(ip) || [];
  if (ipHits.length >= 3 || globalHits.length >= 30) return json(res, 429, { error: 'Demo limit reached. Please try again later.' });
  ipHits.push(now); hitsByIp.set(ip, ipHits); globalHits.push(now);

  const job = sendQueue.then(async () => {
    if (!/^0x[0-9a-fA-F]{64}$/.test(process.env.AGENT_PRIVATE_KEY || '')) return json(res, 503, { error: 'The live demo is temporarily unavailable.' });
    const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY);
    try {
      const [[flagsValue, circuitAllows, mirrorAllows], remaining, balance, agentBalance] = await Promise.all([
        publicClient.readContract({ address: vault, abi, functionName: 'preview', args: [payee, amount] }),
        publicClient.readContract({ address: vault, abi, functionName: 'remainingBudget' }),
        publicClient.readContract({ address: vault, abi, functionName: 'balance' }),
        publicClient.getBalance({ address: account.address }),
      ]);
      if (agentBalance < parseEther('0.00006')) return json(res, 503, { error: 'Demo out of gas, try later.' });
      const flags = Number(flagsValue);
      const allowed = circuitAllows && mirrorAllows;
      const deniedBits = deniedNames.filter((_, bit) => (flags & (1 << bit)) === 0);
      const walletClient = createWalletClient({ account, chain, transport: http(rpc, { timeout: 10000 }) });
      const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
      // Explicit gas bypasses estimateGas, so denied requests produce a real reverted receipt.
      const txHash = await walletClient.writeContract({ address: vault, abi, functionName: 'spend', args: [payee, amount], gas: 200000n, nonce });
      let status = 'pending';
      try { const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 20000 }); status = receipt.status === 'success' ? 'paid' : 'reverted'; }
      catch { /* A broadcast transaction may still confirm after the HTTP response. */ }
      return json(res, 200, { allowed, flags, flagsHex: `0x${flags.toString(16).padStart(2, '0')}`, circuitAllows, mirrorAllows, deniedBits, txHash, status, explorer: `https://www.okx.com/web3/explorer/xlayer/tx/${txHash}`, remainingBudget: formatEther(remaining), vaultBalance: formatEther(balance) });
    } catch {
      return json(res, 503, { error: 'The mainnet RPC or agent is temporarily unavailable. Please try later.' });
    }
  });
  sendQueue = job.then(() => {}, () => {});
  await job;
}
