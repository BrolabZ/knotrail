# Working on Knotrail

Knotrail is an X Layer testnet demo. The current implementation lives under `xlayer/`: Foundry contracts and tests in `src/` and `test/`, the local agent in `agent/`, and the Vite console in `web/`.

## Checks

```sh
forge test --root xlayer
cd xlayer/web && npm ci && npm run build:testnet
cd xlayer/agent && npm ci && node --check server.js
```

`xlayer/deployments/xlayer-testnet.json` contains public contract addresses. `xlayer/.local/` contains disposable testnet-only encrypted keystores and is ignored by Git. Never print, commit or paste keys or passwords.

Use chain ID 1952 for testnet transactions. The reference circuit evaluator on testnet is not an official TapeOut processor. Keep this distinction in user-facing copy and submission material.

The shop and board hold user funds. A policy change that loosens limits or resumes a frozen flow must remain delayed. Test escrow invariants, payout routing and council conflicts when changing contracts.
