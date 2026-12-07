# Knotrail

**Agents move. Rules hold.** Knotrail is an agent spending demo on **X Layer**: the TapeOut policy vault runs on **mainnet (chain 196)**, and the shop, bounty board and DAO run on **testnet (chain 1952)**. A policy vault limits payments; an address-check shop holds buyer funds until delivery; and a community bounty board pays reporters according to earned trust. A local agent handles quotes, reports and evidence review, while contracts decide when money may move.

> **Status:** The seven-NAND policy circuit is taped out on the **official TapeOut processor** [`0xc29d…b2a8`](https://www.okx.com/web3/explorer/xlayer/address/0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8) as **circuit #5** on X Layer mainnet, and the [policy vault `0x5E920366b900d268523ff493Bc978d7Bc309081d`](https://www.okx.com/web3/explorer/xlayer/address/0x5E920366b900d268523ff493Bc978d7Bc309081d) calls it on every payment. Shop, bounty and DAO contracts are on testnet; their testnet vault uses a reference evaluator. This is a demo with tiny limits, not an audited treasury product.

Public app: **https://knotrail-xlayer.vercel.app/** (on-chain reads and wallet actions; the agent service runs locally). Local app: [Home](http://127.0.0.1:4173/) · [How it works](http://127.0.0.1:4173/#how-it-works) · [The shop](http://127.0.0.1:4173/#shop) · [Its ledger](http://127.0.0.1:4173/#ledger) · [Bounties](http://127.0.0.1:4173/#bounties) · [The Range](http://127.0.0.1:4173/#range) · [Proof](http://127.0.0.1:4173/#proof) · [Threat model](http://127.0.0.1:4173/#threat-model). Start the UI below before opening these local links.

## Try the local app

Requires Node.js 22+ and Foundry (`cast`). From the repository root, run the agent and UI in separate terminals:

```sh
cd xlayer/agent
npm ci
npm start
```

```sh
cd xlayer/web
npm ci
npm run dev:testnet
```

Open **[http://127.0.0.1:4173/](http://127.0.0.1:4173/)**. The agent API listens on `127.0.0.1:8787`. Public contract state loads without a wallet; transactions require an injected EVM wallet connected to X Layer testnet.

The agent signs transactions with a Foundry keystore under the Git-ignored `xlayer/.local/agent/` directory. A fresh checkout does **not** include that keystore: public reads work, but quotes, delivery, refunds and bounty review cannot submit transactions until you supply an agent wallet authorized by your contracts. To reproduce the full demo, create testnet-only owner, agent and council wallets, fund them with [test OKB](https://web3.okx.com/xlayer/faucet/xlayerfaucet), and follow the [testnet deployment notes](xlayer/TESTNET.md#live-deployment). Never use demo keys on mainnet or commit passwords and private keys.

## What you can do

| Flow | On-chain rule |
|---|---|
| **Address-check shop** | The agent quotes a price at or above the floor. The buyer signs the request and pays the quote. Funds stay in escrow until the agent delivers a report or the buyer reclaims an expired order. Delivery splits revenue **70% operator / 20% bounty board / 10% retained**. Refunds return only to the original payer. |
| **Community bounties** | Council members post rewards backed by board funds. A reporter claims one bounty at a time and submits evidence. The agent's fixed rules can request a payout; earned points determine automatic payment, one council approval, or a DAO vote. Council members cannot approve their own payout or a bounty they posted. |
| **Policy vault** | An agent requests a payment to a payee and amount. Payee tier, per-payment caps, remaining 24-hour budget and pause state become six circuit inputs. The vault also checks the rule in Solidity before transferring the fixed asset. Tightening and pausing are immediate; loosening waits 24 hours. |
| **Range and ledger** | The local Range sends below-floor quote attempts to the live shop, which emits `QuoteDenied`. The console reads recent order and bounty states from chain. Delivered report files live in the local agent and are anchored by a hash in the shop contract. |

The seller works without a model key through deterministic bargaining. To enable OpenAI-compatible replies and a model veto during bounty review, set `MODEL_BASE_URL`, `MODEL_API_KEY` and `MODEL_NAME` in the agent's local environment. Fixed rules and contract limits remain authoritative.

## Live X Layer testnet contracts

| Contract | Address |
|---|---|
| Policy vault | [`0xd8bebcD52e46C5d7aDc14be96A548d51c8BC68c4`](https://www.okx.com/web3/explorer/xlayer-test/address/0xd8bebcD52e46C5d7aDc14be96A548d51c8BC68c4) |
| Address-check shop | [`0x009284a905d0691E568282999c36C291C43B72Ad`](https://www.okx.com/web3/explorer/xlayer-test/address/0x009284a905d0691E568282999c36C291C43B72Ad) |
| Bounty board | [`0x0b940456b6DA8857F1E128878831b329216d679d`](https://www.okx.com/web3/explorer/xlayer-test/address/0x0b940456b6DA8857F1E128878831b329216d679d) |
| Council DAO | [`0xc8bc289e7A2614C13f8b3b702B814c6F4b422731`](https://www.okx.com/web3/explorer/xlayer-test/address/0xc8bc289e7A2614C13f8b3b702B814c6F4b422731) |
| Reference circuit processor | [`0x209C9869D9510AE8FF00F1e4bE96235Fd43926fc`](https://www.okx.com/web3/explorer/xlayer-test/address/0x209C9869D9510AE8FF00F1e4bE96235Fd43926fc) |

The full address and transaction record is in [`xlayer/deployments/xlayer-testnet.json`](xlayer/deployments/xlayer-testnet.json). A [shop quote, escrow payment, delivery and refund](xlayer/TESTNET.md#live-deployment), a [council bounty payout](xlayer/TESTNET.md#live-deployment), and a [Range denial](xlayer/TESTNET.md#live-deployment) have been exercised on testnet.

## How the payment boundary works

```mermaid
flowchart LR
    A[Agent request] --> V[Policy vault]
    V --> C[Seven-NAND evaluator]
    C --> V
    V --> S[Solidity safety check]
    S -->|allowed| P[Fixed-asset payment]
    S -->|denied| D[No transfer]
    B[Buyer payment] --> E[Shop escrow]
    E -->|delivery| R[Operator + bounty board + retained share]
    E -->|delivery expires| F[Buyer reclaim]
```

The vault constructs the circuit input from its own state. The agent supplies only a payee and amount; it cannot choose arbitrary calldata or a different asset for that vault. The seven-gate netlist and all 64 possible inputs are checked by [`policy_circuit.py`](xlayer/script/policy_circuit.py). The board's owner is a two-of-three EVM DAO, and its contract enforces council conflicts and earned-trust tiers.

## Verify and build

Requires Foundry, Python 3 and Node.js 22+.

```sh
python3 xlayer/script/policy_circuit.py
forge test --root xlayer
cd xlayer/web && npm ci && npm run build:testnet
```

The Foundry suite currently covers vault limits, circuit behavior, escrow and refund invariants, bounty trust, council conflicts and DAO actions. To deploy your own testnet contracts, use [`deploy_testnet.py`](xlayer/script/deploy_testnet.py) for the reference processor and vault, then [`deploy_flows_testnet.py`](xlayer/script/deploy_flows_testnet.py) for the shop, board and DAO. Both scripts refuse an RPC with the wrong chain ID.

## Current limits

- Only the policy vault is on mainnet with the official TapeOut processor ([deployment record](xlayer/deployments/xlayer-mainnet.json)). The shop, bounty board and DAO remain on testnet, where the vault uses a reference evaluator.
- Payments stay on X Layer testnet. There is no cross-chain budget, Chain Signatures route or Intents swap in this build.
- The agent runs locally with a disposable EOA key; it is not a protocol-limited agent key. The hosted app cannot reach the agent; agent-signed actions and the Range need the local agent.
- Address checks use X Layer RPC activity, protected-address lookalikes and the on-chain community list. They do not yet include a complete transaction history or explorer scam flag.
- Report content is stored by the local agent. The chain anchors its hash, but report availability depends on that service.

See the [full testnet feature status](xlayer/TESTNET.md), [technical guide and mainnet path](xlayer/README.md), [submission draft](xlayer/SUBMISSION.md) and [license](LICENSE).
