# Notice

Knotrail is derived from [Pursestrings](https://github.com/Abdul-Jimoh/pursestrings) by Abdul Jimoh, licensed under the Apache License 2.0 (see [LICENSE](LICENSE)). The git history of this repository includes the original Pursestrings commits.

Adapted from Pursestrings: the product concepts (an agent-run address-check shop with escrow and refunds, a community bounty board with earned trust, council and DAO approvals, and the adversarial "Range") and the policy rules (payee tiers, per-payment caps, a rolling budget, immediate tightening and delayed loosening). Knotrail's interface is rebuilt for its X Layer flows and uses its own name, copy and graphics. The current visual direction takes inspiration from Sup Wallet's light, cobalt-accented interface and orbital motion; its code and assets were not copied.

Changed for Knotrail (X Layer × TapeOut, December 2026): the NEAR contracts, apps and services were removed and replaced by new work under `xlayer/`, including the seven-NAND TapeOut policy circuit and checker, the `TapePolicyVault`, `XLayerShop`, `XLayerBountyBoard` and `XLayerCouncilDAO` Solidity contracts with Foundry tests, a local agent service, and a web console. The circuit is taped out on the official TapeOut processor on X Layer mainnet (see `xlayer/deployments/xlayer-mainnet.json`).
