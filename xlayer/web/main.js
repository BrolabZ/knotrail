import { createPublicClient, createWalletClient, custom, formatUnits, http, isAddress, parseAbi, parseAbiItem, parseUnits } from 'viem';
import './style.css';
import './motion.css';

const $ = (id) => document.getElementById(id);
const vaultAddress = import.meta.env.VITE_VAULT_ADDRESS?.trim();
const chainId = Number(import.meta.env.VITE_CHAIN_ID || 196);
if (![196, 1952].includes(chainId)) throw new Error('VITE_CHAIN_ID must be 196 or 1952.');
const testnet = chainId === 1952;
const rpcUrl = import.meta.env.VITE_RPC_URL || (testnet ? 'https://testrpc.xlayer.tech/terigon' : 'https://rpc.xlayer.tech');
const explorer = testnet ? 'https://www.okx.com/web3/explorer/xlayer-test' : 'https://www.okx.com/web3/explorer/xlayer';
const chain = { id: chainId, name: testnet ? 'X Layer Testnet' : 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } }, blockExplorers: { default: { name: 'OKX Explorer', url: explorer } } };
const abi = parseAbi([
  'function owner() view returns (address)', 'function agent() view returns (address)', 'function asset() view returns (address)',
  'function trustedCap() view returns (uint256)', 'function reviewedCap() view returns (uint256)', 'function rollingLimit() view returns (uint256)',
  'function remainingBudget() view returns (uint256)', 'function balance() view returns (uint256)', 'function paused() view returns (bool)',
  'function processor() view returns (address)', 'function circuitId() view returns (uint256)',
  'function payeeTier(address) view returns (uint8)', 'function pendingPayee(address) view returns (uint8 tier, uint64 executeAt)',
  'function preview(address,uint256) view returns (uint8 flags,bool circuitAllows,bool mirrorAllows)',
  'function fund(uint256)', 'function spend(address,uint256)', 'function schedulePayee(address,uint8)', 'function activatePayee(address)',
  'function blockPayee(address)', 'function pause()', 'function scheduleUnpause()', 'function unpause()',
]);
const tokenAbi = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function approve(address,uint256) returns (bool)']);
const paidEvent = parseAbiItem('event Paid(address indexed agent,address indexed payee,uint256 amount,uint8 tier,uint8 policyFlags)');
const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
const tapeoutAddress = '0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8';
const mainnetClient = createPublicClient({ chain: { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.xlayer.tech'] } } }, transport: http('https://rpc.xlayer.tech', { timeout: 8000 }) });
const tapeoutAbi = parseAbi(['function eval(uint256 id,bytes inputs) view returns (bytes)']);
const bitLabels = ['Trusted payee', 'Reviewed payee', 'Under trusted cap', 'Under reviewed cap', 'Within 24h budget', 'Vault active'];
let simTimer;
let simRequest = 0;
let walletClient;
let account;
let vault;
let tokenDecimals = 18;
let tokenSymbol = 'OKB';
let loadInProgress = false;

function compact(value) { return value ? `${value.slice(0, 6)}…${value.slice(-4)}` : '—'; }
function amount(value) { return Number(formatUnits(value, tokenDecimals)).toLocaleString('en-US', { maximumFractionDigits: 6 }); }
function toast(message, error = false) { const el = $('toast'); el.textContent = message; el.className = error ? 'error' : ''; el.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { el.hidden = true; }, 6000); }
function setStatus(message, tone = '') { $('status').textContent = message; $('status').className = `status-chip ${tone}`; }
function parseAmount(inputId) { const raw = $(inputId).value.trim(); if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new Error('Enter a valid positive amount.'); const value = parseUnits(raw, tokenDecimals); if (value <= 0n) throw new Error('Amount must be greater than zero.'); return value; }
async function read(name, args = []) { return publicClient.readContract({ address: vaultAddress, abi, functionName: name, args }); }
async function connect() {
  if (!window.ethereum) throw new Error('Install or open an EVM wallet, then connect on X Layer.');
  try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] }); }
  catch (error) {
    if (error.code !== 4902) throw error;
    await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}`, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: [rpcUrl], blockExplorerUrls: [explorer] }] });
  }
  walletClient = createWalletClient({ chain, transport: custom(window.ethereum) });
  [account] = await walletClient.requestAddresses();
  $('connect').textContent = compact(account);
  toast(`Connected ${compact(account)} on ${chain.name}`);
  return account;
}
async function ensureWallet() { return connect(); }
async function write(functionName, args = []) {
  if (!vaultAddress) throw new Error('Deploy a vault and configure VITE_VAULT_ADDRESS first.');
  await ensureWallet();
  const hash = await walletClient.writeContract({ account, address: vaultAddress, abi, functionName, args });
  toast(`Transaction sent: ${compact(hash)}`);
  await publicClient.waitForTransactionReceipt({ hash });
  await loadVault();
  return hash;
}
async function loadVault() {
  if (!vaultAddress || loadInProgress) return;
  loadInProgress = true;
  try {
    const [owner, agent, asset, trustedCap, reviewedCap, rollingLimit, remaining, balance, paused, processor, circuitId] = await Promise.all([
      read('owner'), read('agent'), read('asset'), read('trustedCap'), read('reviewedCap'), read('rollingLimit'), read('remainingBudget'), read('balance'), read('paused'), read('processor'), read('circuitId'),
    ]);
    if (asset !== '0x0000000000000000000000000000000000000000') {
      [tokenDecimals, tokenSymbol] = await Promise.all([
        publicClient.readContract({ address: asset, abi: tokenAbi, functionName: 'decimals' }),
        publicClient.readContract({ address: asset, abi: tokenAbi, functionName: 'symbol' }),
      ]);
      tokenDecimals = Number(tokenDecimals);
    }
    vault = { owner, agent, asset, trustedCap, reviewedCap, rollingLimit, remaining, balance, paused, processor, circuitId };
    $('live-vault').hidden = false; $('unconfigured').hidden = true;
    $('vault-address').textContent = compact(vaultAddress);
    $('balance').textContent = amount(balance);
    $('asset-symbol').textContent = tokenSymbol;
    $('agent').textContent = compact(agent);
    $('trusted-cap').textContent = `${amount(trustedCap)} ${tokenSymbol}`;
    $('reviewed-cap').textContent = `${amount(reviewedCap)} ${tokenSymbol}`;
    $('remaining').textContent = `${amount(remaining)} ${tokenSymbol}`;
    $('vault-link').href = `${explorer}/address/${vaultAddress}`;
    $('processor-link').href = `${explorer}/address/${processor}`;
    $('processor-link').title = `${testnet ? 'Reference' : 'TapeOut'} circuit #${circuitId}`;
    setStatus(paused ? 'VAULT PAUSED' : testnet ? 'LIVE TESTNET DEMO' : 'LIVE ON X LAYER', paused ? 'paused' : 'live');
  } catch (error) { setStatus('RPC / CONTRACT ERROR', 'paused'); toast(error.shortMessage || error.message, true); }
  finally { loadInProgress = false; }
}
function circuit(flags) {
  const signals = [0, 1, ...Array.from({ length: 6 }, (_, bit) => (flags >> bit) & 1)];
  for (const [a, b] of [[2, 4], [3, 5], [8, 9], [10, 6], [11, 11], [12, 7], [13, 13]]) signals.push(1 - (signals[a] & signals[b]));
  return signals.at(-1);
}
function simulate() {
  const tier = Number($('sim-tier').value);
  const payment = Number($('sim-amount').value);
  const trusted = Number($('sim-trusted').value);
  const reviewed = Number($('sim-reviewed').value);
  const budget = Number($('sim-budget').value);
  const active = $('sim-active').value === '1';
  const checks = [tier === 2, tier === 1, payment > 0 && payment <= trusted, payment > 0 && payment <= reviewed, payment > 0 && payment <= budget, active];
  const flags = checks.reduce((bits, pass, i) => bits | (Number(pass) << i), 0);
  const labels = ['TRUSTED PAYEE', 'REVIEWED PAYEE', 'UNDER TRUSTED CAP', 'UNDER REVIEWED CAP', 'WITHIN 24H BUDGET', 'VAULT ACTIVE'];
  $('sim-bits').replaceChildren(...checks.map((pass, i) => { const item = document.createElement('div'); item.className = pass ? 'bit on' : 'bit'; item.innerHTML = `<span>${labels[i]}</span><b>${pass ? '1' : '0'}</b>`; return item; }));
  const verdict = circuit(flags) === 1;
  $('sim-verdict').className = `verdict ${verdict ? 'allowed' : 'denied'}`;
  $('sim-verdict').querySelector('strong').textContent = verdict ? 'ALLOW' : 'DENY';
  $('sim-verdict').querySelector('small').textContent = verdict ? '0x01' : '0x00';
  $('sim-crosscheck').textContent = `Local seven-gate netlist cross-check: ${verdict ? '0x01 · ALLOW' : '0x00 · DENY'}`;
  const request = ++simRequest;
  clearTimeout(simTimer);
  $('live-circuit').textContent = `Asking circuit #5 on X Layer mainnet · flags 0x${flags.toString(16).padStart(2, '0')}…`;
  simTimer = setTimeout(async () => {
    try {
      const output = await mainnetClient.readContract({ address: tapeoutAddress, abi: tapeoutAbi, functionName: 'eval', args: [5n, `0x${flags.toString(16).padStart(2, '0')}`] });
      if (request !== simRequest) return;
      const allowed = output === '0x01';
      const el = $('live-circuit');
      el.replaceChildren();
      const dot = document.createElement('span'); dot.className = 'live-dot';
      const label = document.createElement('strong'); label.textContent = `Circuit #5 on X Layer mainnet answered ${output} · ${allowed ? 'ALLOW' : 'DENY'}`;
      const link = document.createElement('a'); link.href = `https://www.okx.com/web3/explorer/xlayer/address/${tapeoutAddress}`; link.target = '_blank'; link.rel = 'noreferrer'; link.textContent = 'View processor ↗';
      const byte = document.createElement('small'); byte.textContent = `flags 0x${flags.toString(16).padStart(2, '0')}`;
      el.append(dot, label, byte, link);
      el.className = `live-circuit ${allowed ? 'allowed' : 'denied'}`;
    } catch {
      if (request === simRequest) { $('live-circuit').textContent = `Mainnet RPC unavailable · flags 0x${flags.toString(16).padStart(2, '0')}. Local result shown below.`; $('live-circuit').className = 'live-circuit unavailable'; }
    }
  }, 250);
}
function renderTryResult(data) {
  const el = $('try-result'); el.replaceChildren();
  const title = document.createElement('strong'); title.textContent = data.status === 'paid' ? 'ALLOWED / PAID' : data.status === 'reverted' ? 'DENIED / REVERTED' : data.allowed ? 'ALLOWED / PENDING' : 'DENIED / PENDING';
  const detail = document.createElement('p'); detail.textContent = `Circuit ${data.circuitAllows ? 'allow' : 'deny'} · vault mirror ${data.mirrorAllows ? 'allow' : 'deny'} · flags ${data.flagsHex}`;
  const chips = document.createElement('div'); chips.className = 'try-bit-list';
  bitLabels.forEach((label, i) => { const chip = document.createElement('span'); const on = (data.flags & (1 << i)) !== 0; chip.className = on ? 'try-bit on' : 'try-bit off'; chip.textContent = `${i}: ${label} ${on ? '1' : '0'}`; chips.append(chip); });
  el.append(title, detail, chips);
  if (data.explorer) { const link = document.createElement('a'); link.href = data.explorer; link.target = '_blank'; link.rel = 'noreferrer'; link.textContent = 'View transaction on OKX Explorer ↗'; el.append(link); }
  el.className = `feedback ${data.status === 'paid' ? 'success' : 'error'}`;
}
document.querySelectorAll('[data-try-amount]').forEach((button) => button.addEventListener('click', () => { $('try-amount').value = button.dataset.tryAmount; }));
$('try-submit').addEventListener('click', async () => {
  const button = $('try-submit'); const result = $('try-result');
  button.disabled = true; result.className = 'feedback'; result.textContent = 'Simulating via circuit #5… then broadcasting a mainnet transaction…';
  try {
    const response = await fetch('/api/try', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payee: $('try-payee').value, amount: $('try-amount').value.trim() }) });
    if (response.status === 404) throw new Error('Live demo runs on the hosted site.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The payment request could not be completed.');
    renderTryResult(data);
    loadVault();
  } catch (error) { result.textContent = error.message || 'The payment request could not be completed.'; result.className = 'feedback error'; }
  finally { button.disabled = false; }
});
async function preview() {
  if (!vault) throw new Error('A deployed vault is needed for a live preview.');
  const payee = $('payee').value.trim(); if (!isAddress(payee)) throw new Error('Enter a valid payee address.');
  const value = parseAmount('pay-amount');
  const [tier, result, pending] = await Promise.all([read('payeeTier', [payee]), read('preview', [payee, value]), read('pendingPayee', [payee])]);
  const [flags, circuitAllows, mirrorAllows] = result;
  const outcome = circuitAllows && mirrorAllows ? 'ALLOW' : 'DENY';
  $('preview-result').textContent = `${outcome} · Tier ${tier} · circuit ${circuitAllows ? '1' : '0'} · vault ${mirrorAllows ? '1' : '0'} · input 0x${Number(flags).toString(16).padStart(2, '0')}${pending[1] > 0n ? ` · pending until ${new Date(Number(pending[1]) * 1000).toLocaleString()}` : ''}`;
  $('preview-result').className = `feedback ${outcome === 'ALLOW' ? 'success' : 'error'}`;
}
async function fund() {
  if (!vault) throw new Error('A deployed vault is needed to fund.');
  const value = parseAmount('fund-amount');
  await ensureWallet();
  if (vault.asset === '0x0000000000000000000000000000000000000000') {
    const hash = await walletClient.sendTransaction({ account, to: vaultAddress, value });
    toast(`Funding transaction: ${compact(hash)}`);
    await publicClient.waitForTransactionReceipt({ hash });
    await loadVault();
  } else {
    const approval = await walletClient.writeContract({ account, address: vault.asset, abi: tokenAbi, functionName: 'approve', args: [vaultAddress, value] });
    await publicClient.waitForTransactionReceipt({ hash: approval });
    await write('fund', [value]);
  }
}
async function loadPayments() {
  if (!vaultAddress) return;
  try {
    const head = await publicClient.getBlockNumber();
    const span = testnet ? 10_000n : 99n; // X Layer mainnet RPC caps eth_getLogs at 100 blocks
    const fromBlock = head > span ? head - span : 0n;
    const events = await publicClient.getLogs({ address: vaultAddress, event: paidEvent, fromBlock, toBlock: head });
    if (events.length) $('preview-result').title = `${events.length} recent payments found on ${chain.name}`;
  } catch { /* Some public RPCs limit log ranges. The console remains usable. */ }
}
function action(id, callback, resultId) { $(id).addEventListener('click', async () => { const button = $(id); button.disabled = true; try { const outcome = await callback(); if (resultId && outcome) { $(resultId).textContent = outcome; $(resultId).className = 'feedback success'; } } catch (error) { const message = error.shortMessage || error.message || String(error); toast(message, true); if (resultId) { $(resultId).textContent = message; $(resultId).className = 'feedback error'; } } finally { button.disabled = false; } }); }
function ownerPayee() { const value = $('owner-payee').value.trim(); if (!isAddress(value)) throw new Error('Enter a valid payee address.'); return value; }

$('connect').addEventListener('click', () => connect().catch((error) => toast(error.message, true)));
for (const id of ['sim-tier', 'sim-amount', 'sim-trusted', 'sim-reviewed', 'sim-budget', 'sim-active']) $(id).addEventListener('input', simulate);
action('preview', preview, 'preview-result');
action('fund', fund);
action('pay', async () => { if (import.meta.env.VITE_AGENT_API === '' || (import.meta.env.MODE === 'production' && !import.meta.env.VITE_AGENT_API)) throw new Error('The agent service runs locally for this demo; on-chain reads and wallet actions still work.'); const payee = $('payee').value.trim(); if (!isAddress(payee)) throw new Error('Enter a valid payee address.'); await write('spend', [payee, parseAmount('pay-amount')]); return `Payment confirmed on ${chain.name}.`; }, 'preview-result');
action('schedule-payee', async () => { await write('schedulePayee', [ownerPayee(), Number($('tier').value)]); return 'Payee scheduled. Activate after 24 hours.'; }, 'owner-result');
action('activate-payee', async () => { await write('activatePayee', [ownerPayee()]); return 'Payee is active.'; }, 'owner-result');
action('block-payee', async () => { await write('blockPayee', [ownerPayee()]); return 'Payee blocked immediately.'; }, 'owner-result');
action('pause', async () => { await write('pause'); return 'Vault paused.'; }, 'owner-result');
action('schedule-unpause', async () => { await write('scheduleUnpause'); return 'Resume scheduled for 24 hours from now.'; }, 'owner-result');
action('unpause', async () => { await write('unpause'); return 'Vault active.'; }, 'owner-result');

if (testnet) {
  $('hero-proof-copy').textContent = 'TapeOut-format reference circuit on X Layer testnet';
  $('chain-label').textContent = 'X LAYER TESTNET · 1952';
  $('processor-heading').textContent = 'REFERENCE PROCESSOR';
  $('processor-row-label').textContent = 'TapeOut-format reference circuit';
  $('network-note').hidden = false;
  $('deployment-copy').textContent = 'On X Layer testnet, deploy TestnetTapeFactory, then deploy TapePolicyVault with its processor and circuit ID 1. This reference adapter evaluates the exact seven-NAND TapeOut-format netlist, but it is not an official TapeOut processor or a hackathon-eligible TapeOut deployment. See xlayer/TESTNET.md for commands.';
  $('status-intro').textContent = 'The shop, board, DAO and their reference evaluator are on X Layer testnet. The circuit inspector separately asks the official TapeOut circuit #5 on mainnet, and the payment challenge uses the mainnet vault.';
  $('status-vault-title').textContent = 'Works on testnet';
  $('status-vault-copy').textContent = 'Shop quotes, held payments, delivery, refunds, bounty claims and payouts, DAO actions, and vault payments.';
  $('status-agent-title').textContent = 'Works in the local demo';
  $('status-agent-copy').textContent = 'Address reports, agent review, Range prompts and the circuit inspector need this local app or agent service.';
  $('status-limits-title').textContent = 'Not in this build';
  $('status-limits-copy').textContent = 'Official TapeOut tapeout on X Layer, public hosting, cross-chain payments and a full transaction-history risk screener.';
  $('tapeout-disclaimer').textContent = 'The testnet vault uses a reference evaluator with TapeOut-format inputs. This inspector separately queries the official TapeOut processor on X Layer mainnet; the two vaults are distinct.';
  $('trust-heading').textContent = 'TESTNET DEMO';
  $('trust-owner').textContent = 'The owner can withdraw the vault balance. The local agent uses an ordinary testnet wallet, so protect that key.';
  $('trust-processor').textContent = 'The Range is local; the processor is a TapeOut-format reference implementation, not an official TapeOut circuit.';
  $('footer-network').textContent = 'Testnet demo · chain 1952';
  $('proof-intro').textContent = 'These links open X Layer testnet receipts. They show what the contracts did; the local report content still depends on the agent service.';
  $('mainnet-proof').hidden = true;
  $('sim-amount').value = '40'; $('sim-trusted').value = '200'; $('sim-reviewed').value = '50'; $('sim-budget').value = '300';
  $('sim-note').textContent = 'The live vault also mirrors the safety rule in Solidity. A processor change can stop payments, but cannot make a forbidden payment pass.';
  $('preview-copy').textContent = 'Preview a request on the live circuit, then send it from the configured agent wallet.';
  $('try-look-copy').innerHTML = 'Open the <a href="#ledger">ledger</a> and <a href="#proof">testnet receipts</a> without connecting a wallet.';
  $('try-transaction-copy').innerHTML = 'Connect an EVM wallet on X Layer testnet and get <a href="https://web3.okx.com/xlayer/faucet/xlayerfaucet" target="_blank" rel="noreferrer">test OKB</a>. Agent-signed actions require the local agent service and its authorized testnet key.';
  $('pay-amount').value = '';
  document.querySelector('meta[name="description"]').content = 'Knotrail: an X Layer testnet shop, community bounty board and policy vault for agents. Explore the user flows, live contracts and payment limits.';
} else {
  $('deployment-copy').textContent = 'The policy vault is live on X Layer mainnet with the official TapeOut processor and circuit #5. Inspect the vault, processor and public receipts above. The shop, board and DAO remain on X Layer testnet.';
}
simulate();
if (!vaultAddress || !isAddress(vaultAddress)) { $('unconfigured').hidden = false; $('live-vault').hidden = true; $('vault-address').textContent = 'NOT DEPLOYED'; setStatus(testnet ? 'TESTNET DEPLOYMENT NEEDED' : 'DEPLOYMENT NEEDED'); }
else { loadVault(); loadPayments(); }
