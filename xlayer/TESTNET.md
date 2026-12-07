# Knotrail on X Layer testnet

This build runs on X Layer testnet (chain ID 1952). The policy vault uses a **reference processor** for the same seven-NAND netlist intended for TapeOut. It is not an official TapeOut circuit or an eligible replacement for one. The public [event rules](https://web3.okx.com/xlayer/build-x-series) do not explicitly confirm whether a testnet-only submission qualifies. See the [TAP-10 deployment table](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md).

## Feature status against the original

| Original user flow | X Layer testnet build |
|---|---|
| Constrained agent payment, payee tiers, caps, budget, pause and delayed loosening | Live `TapePolicyVault`; native test OKB, with ERC-20 path tested locally |
| Seller haggles, signs quote, buyer pays, agent delivers, buyer can refund or reclaim | Live `XLayerShop` and local agent; deterministic bargaining works without a model, optional OpenAI-compatible model writes replies |
| Escrow and 70/20/10 revenue split; retained revenue pays agent costs | Live escrow and split; retained 10% can be swept into the policy vault after the refund window |
| Bounty claim, evidence review, earned trust tiers and community scam list | Live `XLayerBountyBoard`; fixed evidence rules and optional model veto run in local agent |
| Council approvals, DAO votes, freeze, timelocked loosening, retraction | Live two-of-three `XLayerCouncilDAO` and board controls; this is a small EVM DAO, not Sputnik |
| Address check | X Layer mainnet RPC first, testnet fallback; contract state and sent-transaction count, protected-address lookalikes and on-chain bounty list. No explorer scam flag or complete transaction history yet |
| Public shop and bounty ledger | On-chain order and bounty states in the console; report files are stored by the local agent and anchored by a delivery hash |
| Public adversarial Range | Local test agent sends below-floor quote attempts to the live shop and records `QuoteDenied` transactions; no hosted public hall of fame or full refund challenge yet |
| Cross-chain signed Base payments, NEAR Intents swaps, one budget across routes | Not ported. X Layer testnet payments stay on X Layer; there is no equivalent trust-minimized NEAR Chain Signatures or Intents implementation here |
| Keyless contract accounts and protocol-limited agent keys | EVM contracts own funds and restrict callable methods; the local agent has a disposable EOA key, not a protocol-level method-limited key |

The product flows run on X Layer testnet, but **this is not full mechanism or security parity** with the original. In particular, do not use the current vault as a cross-chain budget or treat the local Range as the original public challenge.

## Live deployment

Public addresses and deployment transaction hashes are in [`deployments/xlayer-testnet.json`](deployments/xlayer-testnet.json). The main contracts are:

| Contract | Address |
|---|---|
| Shop | `0x009284a905d0691E568282999c36C291C43B72Ad` |
| Bounty board | `0x0b940456b6DA8857F1E128878831b329216d679d` |
| DAO | `0xc8bc289e7A2614C13f8b3b702B814c6F4b422731` |
| Policy vault | `0xd8bebcD52e46C5d7aDc14be96A548d51c8BC68c4` |
| Reference processor | `0x209C9869D9510AE8FF00F1e4bE96235Fd43926fc` |

The owner is `0xb22e151136A5104751828bA04e9440cCD8d16D39`; the separate agent is `0x24518a8DB76885b902165509FB19E95308fA9c9c`. A third local testnet voter completes the DAO. Testnet-only keystores and passwords are ignored under `xlayer/.local/`; never use these addresses or keys on mainnet.

To reproduce deployment with your own testnet wallets, deploy the reference vault with `xlayer/script/deploy_testnet.py`, then run `xlayer/script/deploy_flows_testnet.py --council3 <third-voter-address>` and copy the printed `VITE_*` addresses into the web environment. The flow script saves each step in an ignored state file for safe resumption.

The shop live demo: [quote #1](https://www.okx.com/web3/explorer/xlayer-test/tx/0xb33e6b6fe90905830dc78c1f96a75bbebfc00573c42bf4095b1b1918c4c2b1dd), [escrow payment](https://www.okx.com/web3/explorer/xlayer-test/tx/0x9fe4b17d7e301ca47431dc75d8a9e7d80d2cd21c8754adbfacc717211ede7d50), [delivery](https://www.okx.com/web3/explorer/xlayer-test/tx/0xd278ab5d0807af88c1089f79b98676f25806b29d590d9df0ffd2be7565959738), [partial refund](https://www.okx.com/web3/explorer/xlayer-test/tx/0x7080e420e1b5f9d5dd8ef9953bbf861ef8260f115b7025aefe8ea11b41dd12cc). Order #2 was [paid](https://www.okx.com/web3/explorer/xlayer-test/tx/0x93a5effaecfa0618ee199b5b6ea6b1670464b1ec168138b4092ef323df534df3) and then [automatically delivered](https://www.okx.com/web3/explorer/xlayer-test/tx/0xd13450a53af01c38cf7c0eb198cc7c644180893879211827b9c52863b2fec9f4). The bounty demo: [post](https://www.okx.com/web3/explorer/xlayer-test/tx/0x55558c92ab5ba19799abf31aff89e93ce2171fadca93a864a9e98980a19be2c7), [claim](https://www.okx.com/web3/explorer/xlayer-test/tx/0x9bd84197f70001b603eb6b957fdb9ee3fc0583f2210f978f4cda0939bd3ba89a), [submit](https://www.okx.com/web3/explorer/xlayer-test/tx/0x59ed52ce9c13718ab4dfb84587823ad4cf5ce3c4c86331acf2fc23809da6ada6), [agent request](https://www.okx.com/web3/explorer/xlayer-test/tx/0x5e6343b5df9ec8c43e20f430476e9fd9d69229aa2d566fc0ca39d0a53e948ad3), [council payout](https://www.okx.com/web3/explorer/xlayer-test/tx/0x76b3f80070bf308625fce025a9fb6346d051069a306474f1bb2142a44025e4a4). This bounty names a synthetic lookalike with no known owner for testnet demonstration.

The Range sent a [below-floor quote attempt](https://www.okx.com/web3/explorer/xlayer-test/tx/0x638a0fb2c49401f375a3d6fea48716bc54d457afb28b439e529fc883f7f23714); the live shop emitted `QuoteDenied` and created no payable order.

## Run the demo

From the repo root:

```sh
forge test --root xlayer
cd xlayer/agent && npm ci && npm start
```

In another terminal:

```sh
cd xlayer/web && npm ci && npm run dev:testnet
```

The agent listens on `127.0.0.1:8787` and auto-delivers paid orders while it runs. The console uses an injected EVM wallet for buyer, council and DAO actions. Import only the disposable testnet keystores locally if you want to sign as those demo roles; public reads require no wallet. Set `MODEL_BASE_URL`, `MODEL_API_KEY` and `MODEL_NAME` in the agent's local environment to enable an OpenAI-compatible model for seller prose and reviewer veto. The fixed evidence rules and contracts still control payouts.

The [official X Layer faucet](https://web3.okx.com/xlayer/faucet/xlayerfaucet) funds test OKB. [X Layer's RPC docs](https://web3.okx.com/vi/onchainos/dev-docs/xlayer/developer/rpc-endpoints/rpc-endpoints) list chain ID 1952 and `https://testrpc.xlayer.tech/terigon`.
