# TapeOut Accelerate submission draft

**Project:** Knotrail

**Status:** The policy circuit and vault are live on X Layer mainnet (chain 196) using the official TapeOut factory and processor. The shop, bounty board and DAO run on X Layer testnet (chain 1952). Remaining `[TODO]` items are links to fill before submitting.

## Product and users

Knotrail is a policy vault and two agent-run businesses on X Layer. The shop sells address checks with buyer escrow, agent delivery, refunds and a 70/20/10 revenue split. Its community share funds a bounty board where reporters earn trust through paid reports and payouts are automatic, council approved or DAO voted. The agent can ask the vault to pay an address and amount. The vault determines the payee tier, per-payment cap, remaining 24-hour budget and pause state from its own storage, sends six bits to a TapeOut circuit, and pays only if both the circuit and its Solidity safety check allow it. Treasury owners can block and pause immediately; adding payees or increasing limits waits 24 hours.

The first users are small teams running purchasing, operations or community reward agents. Their current alternatives are a human approving every payment or an agent wallet that can spend too broadly. Our proposed business is a hosted console and agent API sold per active treasury, with an optional usage fee for managed monitoring. We expect repeat use when the same agent makes regular low-value payments to approved vendors; the prototype is not monetized yet.

## TapeOut and X Layer integration

- **Processor contract (X Layer mainnet, official TapeOut factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`):** `0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8`
- **Circuit ID:** `5` ([tapeout transaction](https://www.okx.com/web3/explorer/xlayer/tx/0x9bd48d70ad98f98c2904c588c7c637a89e7c1a71e60ebe2fa9218eb73c553de8))
- **Policy vault (X Layer mainnet):** `0x5E920366b900d268523ff493Bc978d7Bc309081d` ([agent payment approved by the circuit](https://www.okx.com/web3/explorer/xlayer/tx/0x2f788f6cb1029dcb361d34319458394a385e34cc36e8cdbfd244b2ad658afd1c))
- **Testnet shop / bounty board / DAO (chain 1952):** `0x009284a905d0691E568282999c36C291C43B72Ad` / `0x0b940456b6DA8857F1E128878831b329216d679d` / `0xc8bc289e7A2614C13f8b3b702B814c6F4b422731`
- **App link:** https://knotrail-xlayer.vercel.app/ (vault on mainnet; shop and bounties read from testnet; the agent service runs locally)
- **Source code:** https://github.com/BrolabZ/knotrail (branch `build-x-tapeout`)
- **Demo video:** `[TODO: public URL, target under 3 minutes]`

The circuit is a newly written seven-NAND netlist with six inputs and one output. Its output is `active AND withinBudget AND ((trusted AND underTrustedCap) OR (reviewed AND underReviewedCap))`. The vault invokes the TapeOut processor's `eval` method on each payment request. It verifies the registered processor, dimensions, exact netlist hash and two evaluation vectors at deployment. The web console reads live X Layer state, shop orders and bounty decisions, and can send buyer, council, DAO, owner or agent transactions with an injected wallet. On mainnet the vault is bound to the official TapeOut processor and circuit #5; every `preview` and `spend` calls its `eval`. Mainnet limits are deliberately tiny (0.001 OKB trusted cap, 0.002 OKB per day). The testnet build of the same vault uses a reference adapter and is only for rehearsing the shop and bounty flows.

On the hosted site, the circuit inspector sends each combination of the six facts to the official processor's `eval(5, flags)` on mainnet and shows the on-chain answer next to a local netlist cross-check. The **Try to break the vault** panel lets a visitor without a wallet ask the agent to pay the trusted payee or an unknown address. A small serverless function holds the agent key and only adds abuse limits (fixed payees, amount ≤ 0.005 OKB, per-IP and hourly rate limits). The vault and circuit decide: allowed requests are paid on chain, and denied requests are still broadcast so the `PolicyDenied` revert is recorded on chain.

## New work during the event

For this event, we built the TapeOut NAND circuit and checker; the X Layer `TapePolicyVault`, `XLayerShop`, `XLayerBountyBoard` and `XLayerCouncilDAO` contracts; Foundry tests; a local autonomous agent for signed quotes, delivery and bounty review; a wallet console with a live circuit #5 inspector; and the mainnet "Try to break the vault" demo. Product concepts and policy rules adapted from Apache-2.0 source are credited in [NOTICE.md](../NOTICE.md). The web console is publicly hosted; the agent service runs locally. The policy circuit was taped out on the official TapeOut processor on X Layer mainnet during the event; the testnet reference processor is used only for the testnet flows.

## Demo outline (about 2 minutes)

1. Introduce the problem: an agent needs to pay a vendor but should not receive a general treasury key.
2. Show the published X Layer circuit ID and vault address in the explorer and console.
3. Use the console inspector to show six inputs and the circuit's allow/deny output.
4. Preview a request above the trusted cap and show denial. Preview a permitted amount to the deployment payee and send it from the agent wallet.
5. Show the `Paid` event and the recipient balance on X Layer. Pause from the owner wallet, then preview the same request and show denial.
6. Explain who would use this, why they would pay and what was built during the event.

The [event page](https://web3.okx.com/xlayer/build-x-series) currently lists a provisional deadline of 2026-12-07 23:59 UTC (2026-12-08 06:59 in Vietnam). It asks circuit entries for the processor and circuit ID, and apps for an access link and explanation of TapeOut use.
