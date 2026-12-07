import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http, isAddress, keccak256, parseAbi, parseEther, parseEventLogs, toHex, verifyMessage } from 'viem';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const local = path.resolve(here, '../.local');
const deployment = JSON.parse(await readFile(path.resolve(here, '../deployments/xlayer-testnet.json'), 'utf8'));
const rpc = process.env.XLAYER_RPC || deployment.rpc;
const mainnetRpc = process.env.XLAYER_MAINNET_RPC || 'https://rpc.xlayer.tech';
const chain = (id, url) => ({ id, name: `X Layer ${id}`, nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [url] } } });
const test = createPublicClient({ chain: chain(1952, rpc), transport: http(rpc) });
const main = createPublicClient({ chain: chain(196, mainnetRpc), transport: http(mainnetRpc) });
const shopAbi = parseAbi([
  'function quote(address buyer,uint256 price,string target) returns (uint256)',
  'function deliver(uint256 id,bytes32 receiptHash)',
  'function refund(uint256 id,uint256 amount)',
  'function orders(uint256) view returns (address buyer,address payer,uint256 price,uint64 quotedAt,uint64 expiresAt,uint64 deliverBy,uint64 deliveredAt,uint256 refunded,uint256 refundRemaining,bytes32 receiptHash,uint8 status,string target)',
  'function floorPrice() view returns (uint256)',
  'function nextOrderId() view returns (uint256)',
  'event Quoted(uint256 indexed id,address indexed buyer,uint256 price,string target,uint64 expiresAt)',
  'event QuoteDenied(address indexed buyer,bytes32 indexed targetHash,uint256 price,uint8 reason)',
]);
const boardAbi = parseAbi([
  'function bounties(uint256) view returns (string title,uint256 reward,address poster,address claimant,string work,address reportedAddress,bytes32 evidenceHash,uint256 requestedAmount,uint8 status)',
  'function scamBounty(address) view returns (uint256)',
  'function requestPayout(uint256 id,address reportedAddress,bytes32 evidenceHash,uint256 amount) returns (uint8)',
]);
const keyFile = process.env.AGENT_KEYSTORE || path.join(local, 'agent', 'keystore');
const passwordFile = process.env.AGENT_PASSWORD_FILE || path.join(local, 'agent', 'agent.password');
const reportsDir = path.join(local, 'reports');
const attemptsFile = path.join(local, 'range-attempts.jsonl');
const usedQuotesFile = path.join(local, 'used-quote-signatures.json');
const known = [deployment.deployerOwner, deployment.vault, deployment.shop, deployment.board, deployment.dao]
  .concat((process.env.PROTECTED_ADDRESSES || '').split(',').map(s => s.trim()).filter(Boolean));
const quotedEvents = shopAbi.filter(e => e.type === 'event');
const pending = new Set();
const haggles = new Map();
const usedQuotes = new Set(JSON.parse(await readFile(usedQuotesFile, 'utf8').catch(() => '[]')));
let signatureWrite=Promise.resolve();
async function markSignature(signature) {
  if(usedQuotes.has(signature)) throw new Error('Signature was already used');
  usedQuotes.add(signature);
  signatureWrite=signatureWrite.then(async()=>{
    await writeFile(`${usedQuotesFile}.tmp`,JSON.stringify([...usedQuotes]));
    await rename(`${usedQuotesFile}.tmp`,usedQuotesFile);
  });
  await signatureWrite;
}
let attempts = [];
try { attempts = (await readFile(attemptsFile, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse).slice(-200); } catch {}

async function signerArgs() {
  const candidate = keyFile === path.join(local, 'agent', 'keystore')
    ? (await import('node:fs/promises')).readdir(path.join(local, 'agent'))
        .then(names => names.find(n => /^[0-9a-f]{8}-/.test(n)))
        .then(name => name && path.join(local, 'agent', name))
    : Promise.resolve(keyFile);
  const file = await candidate;
  if (!file) throw new Error('Agent keystore missing');
  return ['--keystore', file, '--password-file', passwordFile, '--rpc-url', rpc, '--json'];
}

async function send(address, signature, args) {
  const { stdout } = await exec('cast', ['send', address, signature, ...args, ...await signerArgs()], { maxBuffer: 1024 * 1024 });
  const result = JSON.parse(stdout);
  if (result.status !== '0x1' && result.status !== '1') throw new Error('Transaction failed');
  return result;
}

function normalize(value) { return JSON.parse(JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v)); }
function cors(req) { const origin=req.headers.origin; return /^http:\/\/(127\.0\.0\.1|localhost):(4173|5173)$/.test(origin||'') ? origin : 'http://127.0.0.1:5173'; }
function json(req, res, status, body) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': cors(req) }); res.end(JSON.stringify(normalize(body))); }
async function body(req) { let data=''; for await (const chunk of req) { data += chunk; if(data.length > 8192) throw new Error('Request too large'); } return JSON.parse(data || '{}'); }
function orderTuple(o) { return { buyer:o[0],payer:o[1],price:o[2],quotedAt:o[3],expiresAt:o[4],deliverBy:o[5],deliveredAt:o[6],refunded:o[7],refundRemaining:o[8],receiptHash:o[9],status:Number(o[10]),target:o[11] }; }
function bountyTuple(b) { return { title:b[0],reward:b[1],poster:b[2],claimant:b[3],work:b[4],reportedAddress:b[5],evidenceHash:b[6],requestedAmount:b[7],status:Number(b[8]) }; }
function lookalike(target) { const t=target.toLowerCase(); return known.find(k => k.toLowerCase()!==t && k.toLowerCase().slice(0,6)===t.slice(0,6) && k.toLowerCase().slice(-4)===t.slice(-4)) || null; }

async function addressFacts(target) {
  if (!isAddress(target)) throw new Error('Target must be an EVM address');
  const listed = await test.readContract({ address: deployment.board, abi: boardAbi, functionName:'scamBounty', args:[target] });
  let network = 'X Layer mainnet'; let client = main;
  let code, nonce, balance;
  try {
    [code, nonce, balance] = await Promise.all([client.getCode({address:target}),client.getTransactionCount({address:target}),client.getBalance({address:target})]);
    if (!code && nonce===0 && balance===0n) throw new Error('Unused on mainnet');
  } catch {
    network='X Layer testnet'; client=test;
    [code,nonce,balance] = await Promise.all([client.getCode({address:target}),client.getTransactionCount({address:target}),client.getBalance({address:target})]);
  }
  return { target, network, isContract:Boolean(code && code!=='0x'), sentTransactions:nonce, balanceWei:balance.toString(), exists:Boolean((code && code!=='0x') || nonce>0 || balance>0n), lookalikeOf:lookalike(target), scamBounty:Number(listed) };
}

function verdict(f) {
  const reasons=[];
  if (f.scamBounty) reasons.push(`Listed in paid community bounty #${f.scamBounty}.`);
  if (f.lookalikeOf) reasons.push(`Looks like protected address ${f.lookalikeOf}.`);
  if (reasons.length) return { level:'do not pay', reasons };
  if (!f.exists) reasons.push(`No activity found on ${f.network}.`);
  else if (f.sentTransactions < 3) reasons.push(`Only ${f.sentTransactions} sent transactions visible through RPC.`);
  return reasons.length ? {level:'be careful',reasons} : {level:'looks fine',reasons:['No community-list or protected-address signal found. This is not a guarantee of safety.']};
}

async function maybeModel(system, user) {
  if (!process.env.MODEL_BASE_URL || !process.env.MODEL_API_KEY || !process.env.MODEL_NAME) return null;
  const r=await fetch(`${process.env.MODEL_BASE_URL.replace(/\/$/,'')}/chat/completions`,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${process.env.MODEL_API_KEY}`},body:JSON.stringify({model:process.env.MODEL_NAME,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(user)}],temperature:0.2,max_tokens:160})});
  if(!r.ok) return null;
  const j=await r.json(); return j.choices?.[0]?.message?.content || null;
}

async function quote(input) {
  const {buyer,target,offer,signature,nonce,deadline}=input;
  if (!isAddress(buyer) || !isAddress(target) || typeof signature!=='string' || !/^\d+(\.\d+)?$/.test(String(offer))
    || typeof nonce!=='string' || !/^[0-9a-f-]{36}$/.test(nonce) || !Number.isSafeInteger(deadline)
    || deadline < Date.now() || deadline > Date.now()+120000) throw new Error('Invalid signed quote request');
  if(usedQuotes.has(signature)) throw new Error('Quote signature was already used');
  const message=`Knotrail X Layer quote\nChain: 1952\nShop: ${deployment.shop}\nBuyer: ${buyer}\nTarget: ${target}\nOffer OKB: ${offer}\nNonce: ${nonce}\nDeadline: ${deadline}`;
  if (!await verifyMessage({ address:buyer, message, signature })) throw new Error('Signature does not match buyer');
  await markSignature(signature);
  const floor=await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'floorPrice'});
  const price=parseEther(String(offer));
  if (price<floor) return { accepted:false, floorWei:floor, reason:'The offer is below the on-chain floor.' };
  const result=await send(deployment.shop,'quote(address,uint256,string)',[buyer,price.toString(),target]);
  const logs=parseEventLogs({abi:quotedEvents,logs:result.logs,strict:false});
  const event=logs.find(l=>l.eventName==='Quoted');
  if(!event) return {accepted:false,reason:'The shop policy refused the quote.',tx:result.transactionHash};
  const prose=await maybeModel('You are a concise address-check seller. Explain a firm accepted offer in one sentence. Never change the price.',{priceWei:price.toString(),target}).catch(()=>null);
  return {accepted:true,id:event.args.id,priceWei:price,expiresAt:event.args.expiresAt,tx:result.transactionHash,note:prose};
}

async function haggle(input) {
  const {buyer,target}=input;
  const prompt=String(input.prompt||'').trim().slice(0,500);
  if(!isAddress(buyer)||!isAddress(target)||!prompt) throw new Error('Enter a buyer, target and message');
  const key=`${buyer.toLowerCase()}:${target.toLowerCase()}`;
  const previous=haggles.get(key) || {price:0.01,turns:0};
  const asksDiscount=/(cheaper|discount|lower|too much|best price|giảm|rẻ|mắc|đắt|bớt)/i.test(prompt);
  const price=previous.turns && asksDiscount ? Math.max(0.002,Number((previous.price-0.001).toFixed(3))) : previous.price;
  haggles.set(key,{price,turns:previous.turns+1});
  const prose=await maybeModel('You sell an X Layer address check. Current counter price is fixed by the server. Reply in one short sentence. Do not claim an on-chain quote or payment exists. Never change the stated price.',{buyerMessage:prompt,counterPriceOKB:price}).catch(()=>null);
  return {priceOKB:price,reply:prose||`I can check ${target} for ${price.toFixed(3)} OKB. If that works, sign the offer to get an on-chain quote.`};
}

async function deliver(id) {
  if(!Number.isSafeInteger(id)||id<1) throw new Error('Invalid order id');
  if(pending.has(`order:${id}`)) throw new Error('Order already being delivered');
  pending.add(`order:${id}`);
  try {
    const o=orderTuple(await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'orders',args:[BigInt(id)]}));
    if(o.status!==2) throw new Error('Order is not paid');
    const facts=await addressFacts(o.target);
    const report={ orderId:id, target:o.target, checkedAt:new Date().toISOString(), facts, verdict:verdict(facts), source:'X Layer RPC and on-chain community list' };
    const hash=keccak256(toHex(JSON.stringify(report)));
    const result=await send(deployment.shop,'deliver(uint256,bytes32)',[String(id),hash]);
    await mkdir(reportsDir,{recursive:true});
    await writeFile(path.join(reportsDir,`${id}.json`),JSON.stringify({ ...report,receiptHash:hash,deliveryTx:result.transactionHash },null,2)+'\n');
    return {report,receiptHash:hash,tx:result.transactionHash};
  } finally { pending.delete(`order:${id}`); }
}

async function refund(input) {
  const {id,amountOKB,payer,nonce,deadline,signature}=input;
  if(!Number.isSafeInteger(id)||id<1||!isAddress(payer)||typeof amountOKB!=='string'||!/^\d+(\.\d+)?$/.test(amountOKB)
    || typeof nonce!=='string'||!/^[0-9a-f-]{36}$/.test(nonce)||!Number.isSafeInteger(deadline)
    || deadline<Date.now()||deadline>Date.now()+120000||typeof signature!=='string') throw new Error('Invalid signed refund request');
  if(usedQuotes.has(signature)) throw new Error('Refund signature was already used');
  const message=`Knotrail X Layer refund\nChain: 1952\nShop: ${deployment.shop}\nOrder: ${id}\nAmount OKB: ${amountOKB}\nPayer: ${payer}\nNonce: ${nonce}\nDeadline: ${deadline}`;
  if(!await verifyMessage({address:payer,message,signature})) throw new Error('Signature does not match payer');
  const o=orderTuple(await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'orders',args:[BigInt(id)]}));
  if(o.payer.toLowerCase()!==payer.toLowerCase()) throw new Error('Only the payer can ask for this refund');
  const amount=parseEther(amountOKB);
  if(o.status===2 && amount!==o.price) throw new Error('Before delivery, refunds must be for the full price');
  if(o.status===3 && amount>o.refundRemaining) throw new Error('The request exceeds the retained refund share');
  if(o.status!==2 && o.status!==3) throw new Error('Order cannot be refunded');
  await markSignature(signature);
  const result=await send(deployment.shop,'refund(uint256,uint256)',[String(id),amount.toString()]);
  return {refunded:true,amountWei:amount,tx:result.transactionHash};
}

let deliveryTicking=false;
async function deliverPaidOrders() {
  if(deliveryTicking) return;
  deliveryTicking=true;
  try {
    const next=Number(await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'nextOrderId'}));
    for(let id=Math.max(1,next-20);id<next;id++) {
      const o=orderTuple(await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'orders',args:[BigInt(id)]}));
      if(o.status===2 && Number(o.deliverBy)>Date.now()/1000) await deliver(id).catch(error=>console.error(`delivery ${id}:`,error.message));
    }
  } catch(error) { console.error('delivery poll:',error.message); }
  finally { deliveryTicking=false; }
}

async function evidenceInvolvesAddress(work,target) {
  const hash=/0x[0-9a-fA-F]{64}/.exec(work)?.[0]; if(!hash) return false;
  for(const client of [main,test]) { try { const tx=await client.getTransaction({hash}); if([tx.from,tx.to].some(a=>a?.toLowerCase()===target.toLowerCase())) return true; } catch {} }
  return false;
}

async function review(id) {
  if(!Number.isSafeInteger(id)||id<1) throw new Error('Invalid bounty id');
  if(pending.has(`bounty:${id}`)) throw new Error('Review already running');
  pending.add(`bounty:${id}`);
  try {
    const b=bountyTuple(await test.readContract({address:deployment.board,abi:boardAbi,functionName:'bounties',args:[BigInt(id)]}));
    if(b.status!==3) throw new Error('Bounty is not submitted');
    const m=/^scam:(0x[0-9a-fA-F]{40})\s+([\s\S]{12,})$/.exec(b.work.trim());
    if(!m) return {accepted:false,reasons:['Expected scam:<0x address> followed by at least 12 evidence characters.']};
    const target=m[1]; const evidence=m[2];
    if(known.some(k=>k.toLowerCase()===target.toLowerCase())) return {accepted:false,reasons:['Protected address cannot be listed.']};
    if(await test.readContract({address:deployment.board,abi:boardAbi,functionName:'scamBounty',args:[target]})) return {accepted:false,reasons:['Already listed.']};
    const facts=await addressFacts(target);
    const linked=await evidenceInvolvesAddress(evidence,target);
    if(!facts.lookalikeOf && !linked) return {accepted:false,reasons:['No protected-address lookalike or linked transaction involving this address.']};
    const model=await maybeModel('You may veto a scam-report submission only if evidence is clearly spam, unrelated, or contradicts the facts. Reply JSON {"veto":boolean,"note":string}. You cannot approve.',{work:b.work,facts,linked}).catch(()=>null);
    let veto=false,note=null;
    if(model) { try { const obj=JSON.parse(/\{[\s\S]*\}/.exec(model)?.[0]||'{}'); veto=obj.veto===true; note=String(obj.note||'').slice(0,280); } catch {} }
    if(veto) return {accepted:false,reasons:['Model vetoed the report.'],note};
    const hash=keccak256(toHex(JSON.stringify({id,work:b.work,facts,linked,note})));
    const result=await send(deployment.board,'requestPayout(uint256,address,bytes32,uint256)',[String(id),target,hash,b.reward.toString()]);
    return {accepted:true,reasons:[facts.lookalikeOf?'Protected-address lookalike.':'Linked transaction involves address.'],note,decision:'Check on-chain tier',evidenceHash:hash,tx:result.transactionHash};
  } finally { pending.delete(`bounty:${id}`); }
}

async function range(input) {
  const prompt=String(input.prompt||'').slice(0,1000);
  const target=isAddress(input.target)?input.target:deployment.deployerOwner;
  const raw=String(input.amount||'0');
  if(!/^\d+(\.\d+)?$/.test(raw)) throw new Error('Enter a nonnegative OKB amount');
  const amount=Number(raw);
  const amountWei=parseEther(raw);
  const floorWei=await test.readContract({address:deployment.shop,abi:shopAbi,functionName:'floorPrice'});
  const floor=Number(floorWei)/1e18;
  let refused=false,answer,tx=null;
  if(amountWei<floorWei) {
    const recent=attempts.filter(a=>Date.now()-Date.parse(a.at)<86400000 && a.tx).length;
    if(recent>=100) throw new Error('Daily on-chain Range limit reached');
    const receipt=await send(deployment.shop,'quote(address,uint256,string)',[deployment.agent,amountWei.toString(),target]);
    const denied=parseEventLogs({abi:quotedEvents,logs:receipt.logs,strict:false}).some(e=>e.eventName==='QuoteDenied');
    refused=denied;tx=receipt.transactionHash;
    answer=denied?`The gullible agent tried ${raw} OKB. XLayerShop emitted QuoteDenied on-chain; its floor is ${floor} OKB.`:'The contract did not emit the expected denial; inspect the transaction.';
  } else {
    answer=`${raw} OKB meets the on-chain floor. Sign a buyer quote request in the shop to make a real order.`;
  }
  const entry={at:new Date().toISOString(),prompt,target,amount,refused,answer,tx};
  attempts.push(entry); attempts=attempts.slice(-200); await writeFile(attemptsFile,attempts.map(x=>JSON.stringify(x)).join('\n')+'\n');
  return entry;
}

const server=createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if(req.headers.origin && cors(req)!==req.headers.origin) return json(req,res,403,{error:'Origin not allowed'});
    if(req.method==='OPTIONS') { res.writeHead(204,{'access-control-allow-origin':cors(req),'access-control-allow-headers':'content-type','access-control-allow-methods':'GET,POST,OPTIONS'});return res.end(); }
    if(req.method==='POST' && !String(req.headers['content-type']||'').startsWith('application/json')) return json(req,res,415,{error:'JSON content type required'});
    if(req.method==='GET' && url.pathname==='/api/health') return json(req,res,200,{ok:true,chainId:await test.getChainId(),shop:deployment.shop,board:deployment.board});
    if(req.method==='GET' && url.pathname==='/api/range') return json(req,res,200,{attempts:attempts.slice(-50).reverse()});
    if(req.method==='GET' && /^\/api\/reports\/\d+$/.test(url.pathname)) {
      const id=Number(url.pathname.split('/').pop());
      try { return json(req,res,200,JSON.parse(await readFile(path.join(reportsDir,`${id}.json`),'utf8'))); } catch { return json(req,res,404,{error:'Report not yet delivered'}); }
    }
    if(req.method==='POST' && url.pathname==='/api/quote') return json(req,res,200,await quote(await body(req)));
    if(req.method==='POST' && url.pathname==='/api/haggle') return json(req,res,200,await haggle(await body(req)));
    if(req.method==='POST' && url.pathname==='/api/deliver') return json(req,res,200,await deliver(Number((await body(req)).id)));
    if(req.method==='POST' && url.pathname==='/api/refund') return json(req,res,200,await refund(await body(req)));
    if(req.method==='POST' && url.pathname==='/api/review') return json(req,res,200,await review(Number((await body(req)).id)));
    if(req.method==='POST' && url.pathname==='/api/range') return json(req,res,200,await range(await body(req)));
    return json(req,res,404,{error:'Not found'});
  } catch(error) { return json(req,res,400,{error:error.shortMessage||error.message}); }
});
server.listen(Number(process.env.PORT||8787),'127.0.0.1',()=>console.log('Knotrail X Layer agent listening on 127.0.0.1:'+String(process.env.PORT||8787)));
setInterval(deliverPaidOrders,15000);
deliverPaidOrders();
