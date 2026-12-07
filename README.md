# Knotrail — agents move, rules hold.

An agent spending vault whose every payment is approved by a TapeOut NAND circuit on X Layer mainnet, plus two agent-run businesses: an address-check shop and a community bounty board.

[Live app](https://knotrail-xlayer.vercel.app/) · [Try it in 60 seconds](#try-it-in-60-seconds) · Demo video `[VIDEO_URL]` · [Source](https://github.com/BrolabZ/knotrail) · [Submission notes](xlayer/SUBMISSION.md)

## Live on X Layer mainnet

The vault uses the **official TapeOut processor** on X Layer mainnet (chain 196). These are public on-chain records:

| Proof | X Layer explorer |
|---|---|
| TapeOut factory | [0x1f09DAeFA827f02CBb40967cc91b259763760761](https://www.okx.com/web3/explorer/xlayer/address/0x1f09DAeFA827f02CBb40967cc91b259763760761) |
| TapeOut processor | [0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8](https://www.okx.com/web3/explorer/xlayer/address/0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8) |
| Circuit **#5**, taped out | [Transaction](https://www.okx.com/web3/explorer/xlayer/tx/0x9bd48d70ad98f98c2904c588c7c637a89e7c1a71e60ebe2fa9218eb73c553de8) |
| Policy vault | [0x5E920366b900d268523ff493Bc978d7Bc309081d](https://www.okx.com/web3/explorer/xlayer/address/0x5E920366b900d268523ff493Bc978d7Bc309081d) · [deployment](https://www.okx.com/web3/explorer/xlayer/tx/0x7bf80e9ff844027f76ba5186368a6b00d947d577e80d029456b8f9e7a79043ad) |
| Agent payment approved by circuit | [Transaction](https://www.okx.com/web3/explorer/xlayer/tx/0x2f788f6cb1029dcb361d34319458394a385e34cc36e8cdbfd244b2ad658afd1c) |
| Seven NAND transistors minted | [Transaction](https://www.okx.com/web3/explorer/xlayer/tx/0xf0ac2f928ba0d6601696496ba984193bdebe1ed91bd59472fe81f1c96738bf25) |

The two businesses and their DAO are live on **X Layer testnet (chain 1952)**:

| Testnet contract | Explorer |
|---|---|
| Address-check shop | [0x009284a905d0691E568282999c36C291C43B72Ad](https://www.okx.com/web3/explorer/xlayer-test/address/0x009284a905d0691E568282999c36C291C43B72Ad) |
| Bounty board | [0x0b940456b6DA8857F1E128878831b329216d679d](https://www.okx.com/web3/explorer/xlayer-test/address/0x0b940456b6DA8857F1E128878831b329216d679d) |
| Council DAO | [0xc8bc289e7A2614C13f8b3b702B814c6F4b422731](https://www.okx.com/web3/explorer/xlayer-test/address/0xc8bc289e7A2614C13f8b3b702B814c6F4b422731) |

The testnet vault uses a **reference evaluator**, not the official TapeOut processor. See the [mainnet](xlayer/deployments/xlayer-mainnet.json) and [testnet](xlayer/deployments/xlayer-testnet.json) deployment records.

## Try it in 60 seconds

1. Open the [app](https://knotrail-xlayer.vercel.app/). The Policy console reads live mainnet vault state; public reads need no wallet.
2. In the circuit inspector, flip the six facts. The answer comes live from TapeOut circuit #5 on mainnet.
3. **Try to break the vault** in the live mainnet demo: ask the agent to pay **0.0001 OKB** to the trusted payee (paid on chain if budget remains), then try **0.0015 OKB** or an unknown address (the circuit denies; `spend` reverts on chain). **Small daily budget; rate-limited.**
4. Open the app's [Proof section](https://knotrail-xlayer.vercel.app/#proof) and the explorer transactions above.

## How TapeOut is used

The agent supplies only a payee and amount. The vault fixes the asset, derives six policy facts from its own storage, calls the official processor's `eval(5, flags)` for each `spend`, checks the result again in Solidity, then pays or reverts with `PolicyDenied`.

```mermaid
flowchart LR
    A[Agent] -->|"spend(payee, amount)"| V[Policy vault]
    V -->|derive six facts from storage| F[Flags]
    F -->|"eval(5, flags)"| T[Official TapeOut processor]
    T -->|circuit result| M[Solidity mirror re-checks]
    M -->|allowed| P[Pay fixed asset]
    M -->|denied| D[Revert PolicyDenied]
```

The six input bits, **least significant bit first**, are `trusted`, `reviewed`, `underTrustedCap`, `underReviewedCap`, `withinBudget`, `active`. The circuit computes:

```text
active ∧ withinBudget ∧ ((trusted ∧ underTrustedCap) ∨ (reviewed ∧ underReviewedCap))
```

The seven-NAND netlist is [exhaustively checked over all 64 inputs](xlayer/script/policy_circuit.py). The processor and its beacon are upgradeable: an upgrade can halt spending, but because the vault re-checks the same rule in Solidity, it can never approve a payment the policy forbids. The owner can block a payee, pause, or tighten limits immediately; adding a payee, raising limits, or resuming waits **24 hours**.

## The two businesses (testnet)

- **Address-check shop:** the local agent signs quotes; buyer payments sit in escrow until delivery or refund. Delivery anchors a report hash and splits revenue **70% operator / 20% bounty board / 10% retained**.
- **Community bounty board:** reporters earn trust through paid reports. Trust determines automatic, council-approved, or DAO-voted payouts. Council members cannot approve their own payout or a bounty they posted.

## Who pays

The first users are small teams running purchasing, operations, or community reward agents. They currently rely on a human to approve every payment or give an agent wallet broad spending power. The proposed business is a hosted console and agent API charged per active treasury, with an optional usage fee for managed monitoring. **The prototype is not monetized.**

## Built during the event

This project is derived from [Pursestrings](https://github.com/Abdul-Jimoh/pursestrings) by Abdul Jimoh under [Apache-2.0](LICENSE). Its product concepts and policy rules were adapted; the NEAR code was removed and replaced with new X Layer work: the TapeOut NAND circuit and checker, Solidity vault, shop, board and DAO, Foundry tests, local agent, and web console. See [NOTICE.md](NOTICE.md) for attribution.

## Run locally

Requires Foundry and Node.js 22+. From the repository root:

```sh
forge test --root xlayer
cd xlayer/agent && npm ci && npm start
```

In another terminal:

```sh
cd xlayer/web && npm ci && npm run dev:testnet
```

Open the Vite URL printed by `dev:testnet`. The local agent listens on `127.0.0.1:8787`. Public reads work from a fresh checkout; agent-signed transactions require your own authorized testnet wallet. See the [testnet guide](xlayer/TESTNET.md).

## Limits (honest)

- The shop, bounty board, and DAO are on **testnet**. Their vault uses a reference evaluator, not official TapeOut.
- The agent service runs **locally**. The hosted site cannot sign shop quotes or deliveries by itself.
- Mainnet payment limits are deliberately tiny: **0.001 OKB** per trusted payment and **0.002 OKB** per rolling 24-hour window. The demo is rate-limited.
- This is an **unaudited prototype**. The owner can withdraw the vault's entire balance.

## Repo map

```text
xlayer/
├── src/           Solidity contracts
├── test/          Foundry tests
├── script/        Circuit checker and deployment scripts
├── agent/         Local agent service
├── web/           Vite console
├── deployments/   Public chain records
├── SUBMISSION.md  Judge notes
└── TESTNET.md     Testnet status and demo evidence
```
