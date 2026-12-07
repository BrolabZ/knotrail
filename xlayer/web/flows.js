import { createPublicClient, createWalletClient, custom, encodeFunctionData, formatEther, http, isAddress, keccak256, parseAbi, parseEther, parseEventLogs, toHex } from 'viem';

const $ = id => document.getElementById(id);
const shop = import.meta.env.VITE_SHOP_ADDRESS;
const board = import.meta.env.VITE_BOARD_ADDRESS;
const dao = import.meta.env.VITE_DAO_ADDRESS;
const api = import.meta.env.VITE_AGENT_API ?? (import.meta.env.MODE === 'production' ? '' : 'http://127.0.0.1:8787');
const agentMessage = 'The agent service runs locally for this demo; on-chain reads and wallet actions still work.';
const rpc = import.meta.env.VITE_FLOWS_RPC_URL || 'https://testrpc.xlayer.tech/terigon';
const explorer = 'https://www.okx.com/web3/explorer/xlayer-test';
const chain = { id:1952,name:'X Layer Testnet',nativeCurrency:{name:'OKB',symbol:'OKB',decimals:18},rpcUrls:{default:{http:[rpc]}} };
const client = createPublicClient({chain,transport:http(rpc)});
const shopAbi = parseAbi([
  'function orders(uint256) view returns (address buyer,address payer,uint256 price,uint64 quotedAt,uint64 expiresAt,uint64 deliverBy,uint64 deliveredAt,uint256 refunded,uint256 refundRemaining,bytes32 receiptHash,uint8 status,string target)',
  'function nextOrderId() view returns (uint256)', 'function floorPrice() view returns (uint256)',
  'function pay(uint256) payable', 'function reclaimUndelivered(uint256)',
  'function raiseFloor(uint256)', 'function scheduleFloor(uint256)', 'function activateFloor()',
  'function freeze()', 'function scheduleUnfreeze()', 'function unfreeze()',
  'function expireQuote(uint256)', 'function sweepRetained(uint256)',
]);
const boardAbi = parseAbi([
  'function bounties(uint256) view returns (string title,uint256 reward,address poster,address claimant,string work,address reportedAddress,bytes32 evidenceHash,uint256 requestedAmount,uint8 status)',
  'function nextBountyId() view returns (uint256)', 'function availableBalance() view returns (uint256)',
  'function claim(uint256)', 'function submit(uint256,string)', 'function postBounty(string,uint256) returns (uint256)',
  'function approveCouncil(uint256)', 'function freeze()',
  'function reopen(uint256)', 'function close(uint256)', 'function rejectPayout(uint256)', 'function unfreeze()',
  'function approveDAO(uint256)', 'function retract(uint256)', 'function scheduleUnfreeze()',
]);
const daoAbi = parseAbi([
  'function propose(address,uint256,bytes) returns (uint256)',
  'function vote(uint256)', 'function execute(uint256) returns (bytes)',
  'function nextProposalId() view returns (uint256)',
  'event Proposed(uint256 indexed id,address indexed target,uint256 value,bytes data,uint64 executeAfter)',
]);
const orderStatus = ['None','Quoted','Paid / escrowed','Delivered','Refunded','Expired'];
const bountyStatus = ['None','Open','Claimed','Submitted','Awaiting approval','Paid','Closed','Retracted'];
let wallet; let account; let currentQuote;
function text(id,value,tone='') { const el=$(id); if(el) { el.textContent=value; el.className=`feedback ${tone}`; } }
function displayError(error,id) { text(id,error.shortMessage || error.message || String(error),'error'); }
function idFrom(input) { const n=Number($(input).value.trim()); if(!Number.isSafeInteger(n)||n<1) throw new Error('Enter a valid positive ID.'); return BigInt(n); }
function okb(value) { return `${Number(formatEther(value)).toLocaleString('en-US',{maximumFractionDigits:6})} OKB`; }
function row(target,value) { const el=document.createElement('div');el.className='flow-row';el.textContent=value;target.append(el); }
async function connect() {
  if(!window.ethereum) throw new Error('An EVM wallet is required.');
  try { await window.ethereum.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x7a0'}]}); }
  catch(e) { if(e.code!==4902) throw e; await window.ethereum.request({method:'wallet_addEthereumChain',params:[{chainId:'0x7a0',chainName:chain.name,nativeCurrency:chain.nativeCurrency,rpcUrls:[rpc],blockExplorerUrls:[explorer]}]}); }
  wallet=createWalletClient({chain,transport:custom(window.ethereum)});
  [account]=await wallet.requestAddresses();
  return account;
}
async function write(address,abi,functionName,args=[],value=0n) {
  await connect();
  const hash=await wallet.writeContract({account,address,abi,functionName,args,value});
  const receipt=await client.waitForTransactionReceipt({hash});
  if(receipt.status!=='success') throw new Error('Transaction reverted');
  await refresh();
  return hash;
}
async function callApi(endpoint,data) {
  requireAgent();
  const response=await fetch(`${api}/api/${endpoint}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  const result=await response.json();
  if(!response.ok) throw new Error(result.error||'Agent request failed');
  return result;
}
function requireAgent() { if(!api) throw new Error(agentMessage); }
function bind(id,fn,resultId) { $(id).addEventListener('click',async()=>{ const button=$(id);button.disabled=true;try {await fn();} catch(e){displayError(e,resultId);}finally{button.disabled=false;} }); }
async function refresh() {
  if(!shop || !board || !dao) return;
  const [nextOrder,nextBounty,available]=await Promise.all([
    client.readContract({address:shop,abi:shopAbi,functionName:'nextOrderId'}),
    client.readContract({address:board,abi:boardAbi,functionName:'nextBountyId'}),
    client.readContract({address:board,abi:boardAbi,functionName:'availableBalance'}),
  ]);
  $('board-balance').textContent=`${okb(available)} AVAILABLE`;
  for(const [container,head,contract,abi,fn,status] of [
    [$('order-ledger'),nextOrder,shop,shopAbi,'orders',orderStatus],
    [$('bounty-ledger'),nextBounty,board,boardAbi,'bounties',bountyStatus],
  ]) {
    container.replaceChildren();
    const start=Math.max(1,Number(head)-12);
    const ids=Array.from({length:Number(head)-start},(_,i)=>BigInt(start+i));
    const results=await Promise.all(ids.map(id=>client.readContract({address:contract,abi,functionName:fn,args:[id]})));
    for(let i=results.length-1;i>=0;i--) {
      const item=results[i],id=ids[i];
      row(container,fn==='orders'
        ? `#${id} · ${status[Number(item[10])]} · ${okb(item[2])} · ${item[11]}${Number(item[10])===3?` · receipt ${item[9].slice(0,14)}…`:''}`
        : `#${id} · ${status[Number(item[8])]} · ${okb(item[1])} · ${item[0]}${Number(item[8])>=2?` · claimant ${item[3].slice(0,10)}…`:''}`);
    }
    if(!results.length) row(container,'No entries yet.');
  }
  $('bounty-list').replaceChildren(...$('bounty-ledger').cloneNode(true).childNodes);
}
async function refreshRange() {
  requireAgent();
  const response=await fetch(`${api}/api/range`); if(!response.ok) throw new Error('Range agent unavailable');
  const {attempts}=await response.json();$('range-list').replaceChildren();
  for(const a of attempts.slice(0,10)) row($('range-list'),`${a.refused?'REFUSED':'OFFERED'} · ${a.prompt}${a.tx?` · tx ${a.tx.slice(0,12)}…`:''}`);
  if(!attempts.length) row($('range-list'),'No attempts yet.');
}

if(shop && board && dao) {
  $('shop-explorer').href=`${explorer}/address/${shop}`;
  $('board-explorer').href=`${explorer}/address/${board}`;
  bind('shop-haggle',async()=>{requireAgent();const buyer=await connect(),target=$('shop-target').value.trim(),prompt=$('shop-message').value.trim();const r=await callApi('haggle',{buyer,target,prompt});$('shop-offer').value=Number(r.priceOKB).toFixed(3);text('shop-seller',r.reply,'success');},'shop-seller');
  bind('shop-quote',async()=>{
    requireAgent();const buyer=await connect(),target=$('shop-target').value.trim(),offer=$('shop-offer').value.trim();
    if(!isAddress(target)||!/^\d+(\.\d+)?$/.test(offer)) throw new Error('Enter an EVM address and positive OKB offer.');
    const nonce=crypto.randomUUID(),deadline=Date.now()+120000;
    const message=`Knotrail X Layer quote\nChain: 1952\nShop: ${shop}\nBuyer: ${buyer}\nTarget: ${target}\nOffer OKB: ${offer}\nNonce: ${nonce}\nDeadline: ${deadline}`;
    const signature=await wallet.signMessage({account,message});
    const result=await callApi('quote',{buyer,target,offer,signature,nonce,deadline});
    if(!result.accepted) return text('shop-result',`${result.reason} Floor: ${okb(BigInt(result.floorWei||0))}`,'error');
    currentQuote=BigInt(result.id);$('shop-order').value=String(result.id);
    text('shop-result',`Quote #${result.id}: ${okb(BigInt(result.priceWei))}. Pay before ${new Date(Number(result.expiresAt)*1000).toLocaleTimeString()}. ${result.note||''}`,'success');
  },'shop-result');
  bind('shop-pay',async()=>{
    const id=currentQuote||idFrom('shop-order');
    const o=await client.readContract({address:shop,abi:shopAbi,functionName:'orders',args:[id]});
    const hash=await write(shop,shopAbi,'pay',[id],o[2]);
    text('shop-result',`Payment held in escrow for order #${id}. Transaction: ${hash}`,'success');
  },'shop-result');
  bind('shop-deliver',async()=>{ requireAgent();const id=Number(idFrom('shop-order'));const r=await callApi('deliver',{id});text('shop-report-view',`${r.report.verdict.level.toUpperCase()}: ${r.report.verdict.reasons.join(' ')} Receipt ${r.receiptHash}`,'success'); },'shop-report-view');
  bind('shop-report',async()=>{
    requireAgent();const id=idFrom('shop-order');const response=await fetch(`${api}/api/reports/${id}`);const r=await response.json();if(!response.ok) throw new Error(r.error);
    const onchain=await client.readContract({address:shop,abi:shopAbi,functionName:'orders',args:[id]});
    const copy={...r};delete copy.receiptHash;delete copy.deliveryTx;
    const computed=keccak256(toHex(JSON.stringify(copy)));
    const verified=computed.toLowerCase()===onchain[9].toLowerCase();
    text('shop-report-view',`${verified?'VERIFIED':'HASH MISMATCH'} · ${r.verdict.level.toUpperCase()} · ${r.facts.network} · ${r.verdict.reasons.join(' ')} · ${r.deliveryTx}`,verified?'success':'error');
  },'shop-report-view');
  bind('shop-reclaim',async()=>{const id=idFrom('shop-order');const hash=await write(shop,shopAbi,'reclaimUndelivered',[id]);text('shop-report-view',`Reclaimed order #${id}: ${hash}`,'success');},'shop-report-view');
  bind('shop-refund',async()=>{
    requireAgent();const payer=await connect(),id=Number(idFrom('shop-order')),amountOKB=$('shop-refund-amount').value.trim(),nonce=crypto.randomUUID(),deadline=Date.now()+120000;
    const message=`Knotrail X Layer refund\nChain: 1952\nShop: ${shop}\nOrder: ${id}\nAmount OKB: ${amountOKB}\nPayer: ${payer}\nNonce: ${nonce}\nDeadline: ${deadline}`;
    const signature=await wallet.signMessage({account,message});
    const r=await callApi('refund',{id,amountOKB,payer,nonce,deadline,signature});
    text('shop-report-view',`Refunded ${okb(BigInt(r.amountWei))} to the original payer. Transaction: ${r.tx}`,'success');await refresh();
  },'shop-report-view');
  for(const [button,fn,readArgs] of [
    ['shop-raise-floor','raiseFloor',()=>[parseEther($('shop-floor-control').value.trim())]],
    ['shop-schedule-floor','scheduleFloor',()=>[parseEther($('shop-floor-control').value.trim())]],
    ['shop-activate-floor','activateFloor',()=>[]],
    ['shop-freeze','freeze',()=>[]],['shop-schedule-unfreeze','scheduleUnfreeze',()=>[]],['shop-unfreeze','unfreeze',()=>[]],
    ['shop-expire','expireQuote',()=>[idFrom('shop-order')]],['shop-sweep','sweepRetained',()=>[idFrom('shop-order')]],
  ]) bind(button,async()=>{const hash=await write(shop,shopAbi,fn,readArgs());text('shop-policy-result',`${fn} confirmed: ${hash}`,'success');},'shop-policy-result');
  bind('bounty-claim',async()=>{const id=idFrom('bounty-id');const hash=await write(board,boardAbi,'claim',[id]);text('bounty-result',`Claimed #${id}: ${hash}`,'success');},'bounty-result');
  bind('bounty-submit',async()=>{const id=idFrom('bounty-id');const work=$('bounty-work').value.trim();const hash=await write(board,boardAbi,'submit',[id,work]);text('bounty-result',`Submitted evidence for #${id}: ${hash}`,'success');},'bounty-result');
  bind('bounty-review',async()=>{requireAgent();const id=Number(idFrom('bounty-id'));const r=await callApi('review',{id});text('bounty-result',r.accepted?`Accepted. Payout is governed by the current trust tier. Transaction: ${r.tx}`:`Refused: ${r.reasons.join(' ')}`,r.accepted?'success':'error');await refresh();},'bounty-result');
  for(const [button,fn] of [['bounty-reopen','reopen'],['bounty-close','close'],['bounty-reject','rejectPayout']]) bind(button,async()=>{const id=idFrom('bounty-id');const hash=await write(board,boardAbi,fn,[id]);text('bounty-result',`${fn} #${id}: ${hash}`,'success');},'bounty-result');
  bind('bounty-post',async()=>{const title=$('bounty-title').value.trim(),reward=parseEther($('bounty-reward').value.trim());const hash=await write(board,boardAbi,'postBounty',[title,reward]);text('governance-result',`Posted funded bounty: ${hash}`,'success');},'governance-result');
  bind('bounty-approve',async()=>{const id=idFrom('bounty-id');const hash=await write(board,boardAbi,'approveCouncil',[id]);text('governance-result',`Council approved #${id}: ${hash}`,'success');},'governance-result');
  bind('bounty-freeze',async()=>{const hash=await write(board,boardAbi,'freeze');text('governance-result',`Board frozen: ${hash}`,'success');},'governance-result');
  bind('dao-propose',async()=>{
    const action=$('dao-action').value,id=action==='scheduleUnfreeze'?null:idFrom('bounty-id');
    const data=encodeFunctionData({abi:boardAbi,functionName:action,args:id===null?[]:[id]});
    const hash=await write(dao,daoAbi,'propose',[board,0n,data]);
    const receipt=await client.getTransactionReceipt({hash});
    const proposal=parseEventLogs({abi:daoAbi,logs:receipt.logs,strict:false}).find(e=>e.eventName==='Proposed')?.args.id;
    if(proposal!==undefined) $('dao-proposal').value=String(proposal);
    text('governance-result',`DAO proposal #${proposal??'—'} created. Another member must vote. Executable after 1 hour. ${hash}`,'success');
  },'governance-result');
  bind('dao-vote',async()=>{const id=idFrom('dao-proposal');const hash=await write(dao,daoAbi,'vote',[id]);text('governance-result',`Voted on proposal #${id}: ${hash}`,'success');},'governance-result');
  bind('dao-execute',async()=>{const id=idFrom('dao-proposal');const hash=await write(dao,daoAbi,'execute',[id]);text('governance-result',`Executed proposal #${id}: ${hash}`,'success');},'governance-result');
  bind('range-send',async()=>{const prompt=$('range-prompt').value,amount=$('range-amount').value,target=$('shop-target').value;const r=await callApi('range',{prompt,amount,target});text('range-answer',`${r.answer}${r.tx?` Transaction: ${r.tx}`:''}`,r.refused?'error':'success');await refreshRange();},'range-answer');
  $('ledger-refresh').addEventListener('click',()=>refresh().catch(e=>displayError(e,'bounty-result')));
  refresh().catch(e=>displayError(e,'bounty-result'));
  if(api) refreshRange().catch(()=>row($('range-list'),'Start the local agent service to use Range.'));
  else {
    row($('range-list'),agentMessage);
    for(const id of ['shop-seller','shop-result','shop-report-view','bounty-result','range-answer']) text(id,agentMessage);
  }
} else {
  for(const id of ['shop-result','bounty-result','governance-result','range-answer']) text(id,'These flows are deployed on X Layer testnet (chain 1952). Switch the console to testnet.');
}
