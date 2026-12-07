# Knotrail — X Layer × TapeOut

**Mainnet:** circuit #5 on official TapeOut processor `0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8` and vault `0x5E920366b900d268523ff493Bc978d7Bc309081d` on X Layer mainnet; see [`deployments/xlayer-mainnet.json`](deployments/xlayer-mainnet.json). **Testnet rehearsal and feature-parity status:** [`TESTNET.md`](TESTNET.md), which uses our TapeOut-format reference adapter.

Knotrail runs its official TapeOut policy vault on X Layer mainnet; the address-check shop, bounty board, DAO and reference-adapter vault run on testnet. This directory contains a seven-NAND TapeOut-format policy circuit, an EVM vault, escrow shop, bounty board, council DAO, agent service, tests and wallet console. The circuit was taped out on X Layer mainnet with the steps below (2026-12-07), and the mainnet vault uses it.

## Product

An agent can request a payment to a named payee. It cannot use the vault to choose a different token or execute arbitrary target calls. The vault derives six facts from its own state: the payee's tier, two payment caps, remaining 24-hour budget and pause state. A TapeOut processor evaluates the resulting byte onchain. The vault independently checks the same safety rule before it pays. An owner chooses one initial payee and its tier at deployment, so the first payment can be demonstrated immediately. The owner can later block payees, tighten limits and pause immediately; adding a payee, raising limits or resuming requires a 24-hour delay.

The shop quotes an address check, holds the buyer's test OKB until delivery, then sends 70% to the owner, 20% to the community board and keeps 10% for refunds. After 24 hours, unspent retained revenue can move to the policy vault for agent costs. The board funds bounties from its balance; earned points determine automatic, council or DAO approval. Its owner is a two-of-three testnet DAO. The local agent handles signed quote and refund requests, address checks, evidence review and automatic delivery. An OpenAI-compatible model is optional; without credentials, seller negotiation and evidence rules use deterministic fallback logic.

### Architecture

```text
agent wallet ── spend(payee, amount) ──> TapePolicyVault ── eval(id, flags) ──> TapeOut processor
                                              │
                                              ├─ mirror policy, budget, fixed asset
                                              └─ transfer OKB or selected ERC-20
owner wallet ── schedule / activate / block / pause ──┘

buyer ── signed offer ──> local agent ── quote ──> XLayerShop
buyer ── pay quote ─────────────────────────────> escrow
local agent ── check + deliver ─────────────────> 70% owner / 20% board / 10% retained
reporter ── claim + evidence ───────────────────> XLayerBountyBoard
local agent ── request payout ──────────────────> auto / council / DAO
DAO members ── propose + vote ──────────────────> retract, high-tier payout, policy loosening
```

Circuit inputs, least-significant bit first: `trusted`, `reviewed`, `underTrustedCap`, `underReviewedCap`, `withinBudget`, `active`. Output: `active && withinBudget && ((trusted && underTrustedCap) || (reviewed && underReviewedCap))`. The seven NAND records are generated and exhaustively checked over all 64 inputs by [`script/policy_circuit.py`](script/policy_circuit.py). The contract pins their Keccak-256 hash, circuit dimensions and two output vectors at construction. The Solidity mirror means a TapeOut processor upgrade can halt spending, but cannot allow a payment that the vault's policy forbids. TapeOut's X Layer factory and circuit beacon are currently upgradeable, so the mirror is a deliberate safety boundary.

## Run locally

Requires Foundry, Python 3 and Node.js 22+.

```sh
python3 xlayer/script/policy_circuit.py
forge test --root xlayer -vv
cd xlayer/agent && npm ci && npm start
# In another terminal:
cd xlayer/web && npm ci && npm run dev:testnet
```

Open the Vite URL printed by `npm run dev:testnet`. The local agent binds to `127.0.0.1:8787` and uses the ignored testnet-only Foundry keystore in `xlayer/.local/agent/`. The console reads live X Layer testnet contracts; the circuit inspector is a local simulation. `npm run build:testnet` checks the web bundle. The testnet processor is a reference adapter, not an official TapeOut transaction.

## Deploy on X Layer mainnet

The [hackathon requires a TapeOut integration on X Layer, relevant contract addresses, an access link and substantial new work](https://web3.okx.com/xlayer/build-x-series). Its public rules do **not** explicitly say “mainnet only” or confirm that a testnet-only entry is eligible. The official TapeOut factory listed in TAP-10 has code on X Layer mainnet (chain 196); a read of the same address on X Layer testnet (chain 1952) returned no code on 2026-12-06. We therefore use mainnet for the submission path and testnets/forks for rehearsal. Deployment needs a wallet with BEM for minting and OKB for tapeout, gas and vault funding. Keep its private key out of this repository and chat; the examples below use a **local Foundry keystore**. A dedicated demo wallet and small funding amount are appropriate for an unaudited prototype.

Factory: `0x1f09DAeFA827f02CBb40967cc91b259763760761`, chain ID `196`, RPC `https://rpc.xlayer.tech`. These values come from [TAP-10's X Layer deployment table](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md) and live RPC checks. [TAP-02](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md) specifies the netlist encoding and the `tapeout(bytes,uint32,uint32)` interface. **Older mint examples that attach an OKB value are stale:** on an X Layer fork at block 77,781,299, `mint(uint256,uint256)` rejected an OKB value and succeeded only after a BEM allowance. The fee was paid in BEM. The commands below follow that observed implementation, and fees should be rechecked before signing.

1. Choose a processor that has at least seven NAND transistors left. Example processor `0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8` (factory index 489) had spare capacity and zero unit mint price when checked on 2026-12-06. Its economics or availability can change. Read the current values before signing:

   ```sh
   export RPC=https://rpc.xlayer.tech
   export CPU=0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8
   export TRANSISTORS=$(cast call "$CPU" 'transistors()(address)' --rpc-url "$RPC")
   cast chain-id --rpc-url "$RPC"                         # 196
   cast call "$CPU" 'TAPEOUT_FEE()(uint256)' --rpc-url "$RPC"
   cast call "$TRANSISTORS" 'mintPrice()(uint256)' --rpc-url "$RPC"
   cast call "$TRANSISTORS" 'protocolFee()(uint256)' --rpc-url "$RPC"
   cast call "$TRANSISTORS" 'supplyCap()(uint256)' --rpc-url "$RPC"
   cast call "$TRANSISTORS" 'minted()(uint256)' --rpc-url "$RPC"
   ```

2. Import a demo key into Foundry's local encrypted keystore with `cast wallet import knotrail-demo --interactive`. Minting now needs the BEM ERC-20 on X Layer at `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952` (8 decimals), plus OKB for gas. Read its `symbol()` and `decimals()` onchain. Set `MINT_BEM` to `7 × mintPrice + protocolFee` in **BEM base units**, approve that amount, then mint seven NAND transistors (`id = 0`) with **no OKB value**. For the example processor this was `1000000` units (0.01 BEM) on 2026-12-06; re-read it at execution time. Confirm both receipts succeed before continuing.

   ```sh
   export BEM=0x60e62Efa9405d6873C5deaBD4E6CC91c25363952
   export MINT_BEM=<current-BEM-base-unit-amount>
   cast call "$BEM" 'symbol()(string)' --rpc-url "$RPC"
   cast call "$BEM" 'decimals()(uint8)' --rpc-url "$RPC"
   cast send "$BEM" 'approve(address,uint256)' "$TRANSISTORS" "$MINT_BEM" \
     --account knotrail-demo --rpc-url "$RPC"
   cast send "$TRANSISTORS" 'mint(uint256,uint256)' 0 7 \
     --account knotrail-demo --rpc-url "$RPC"
   ```

3. Tape out the generated netlist. Set `TAPEOUT_FEE` to the processor's live `TAPEOUT_FEE()` in wei; the call requires the exact value. Record the minted circuit ID from the transaction receipt or explorer (ERC-721 `Transfer` event). Avoid assuming `nextId()` remains unchanged between reading it and mining.

   ```sh
   export NETLIST=$(python3 xlayer/script/policy_circuit.py | sed -n 's/^netlist=//p')
   export TAPEOUT_FEE=<current-wei-amount>
   cast send "$CPU" 'tapeout(bytes,uint32,uint32)' "$NETLIST" 6 1 \
     --value "$TAPEOUT_FEE" --account knotrail-demo --rpc-url "$RPC"
   ```

4. Verify the circuit. `circuitInfo` must be `(6, 1, 0, 7)`, `netlist` must equal `NETLIST`, and the two vectors must return `0x01` and `0x00` respectively. The vault constructor checks these again and reverts otherwise.

   ```sh
   export CIRCUIT_ID=<id-from-receipt>
   cast call "$CPU" 'circuitInfo(uint256)(uint32,uint32,uint32,uint32)' "$CIRCUIT_ID" --rpc-url "$RPC"
   cast call "$CPU" 'netlist(uint256)(bytes)' "$CIRCUIT_ID" --rpc-url "$RPC"
   cast call "$CPU" 'eval(uint256,bytes)(bytes)' "$CIRCUIT_ID" 0x3f --rpc-url "$RPC"
   cast call "$CPU" 'eval(uint256,bytes)(bytes)' "$CIRCUIT_ID" 0x00 --rpc-url "$RPC"
   ```

5. Deploy the vault. This example selects native OKB (`asset = address(0)`) and caps of 0.02 OKB trusted, 0.005 OKB reviewed and 0.05 OKB per rolling day. Replace `AGENT` with the wallet that will call `spend` and `INITIAL_PAYEE` with a demo recipient address. The initial tier is `2` (trusted), so that payee can receive immediately. The deploying wallet becomes owner. `forge create` reports the vault address.

   ```sh
   export AGENT=<0x-agent-address>
   export INITIAL_PAYEE=<0x-demo-recipient-address>
   forge create --root xlayer src/TapePolicyVault.sol:TapePolicyVault \
     --constructor-args 0x1f09DAeFA827f02CBb40967cc91b259763760761 \
       "$CPU" "$CIRCUIT_ID" 0x0000000000000000000000000000000000000000 \
       "$AGENT" "$INITIAL_PAYEE" 2 \
       20000000000000000 5000000000000000 50000000000000000 \
     --account knotrail-demo --rpc-url "$RPC"
   ```

6. Fund the vault with a small OKB amount, preview a payment to the initial payee and call `spend` from the agent wallet. Also preview a blocked payee to show denial. Further payees require `schedulePayee`, a 24-hour wait and `activatePayee`; `blockPayee` and `pause` work immediately. Do not put more into this prototype than is needed to demonstrate it.

7. Configure the console and build it for hosting:

   ```sh
   cp xlayer/web/.env.example xlayer/web/.env.local
   # Set VITE_VAULT_ADDRESS to the deployed vault address in .env.local.
   cd xlayer/web && npm ci && npm run build
   ```

The web app can be served from `xlayer/web/dist` by any static host. Its wallet actions depend on an injected EVM wallet; all live reads use X Layer RPC. Vite embeds `VITE_*` values into the public bundle, so only addresses and public RPC URLs belong in `.env.local`.

## Hackathon handoff

[`SUBMISSION.md`](SUBMISSION.md) is the entry text and short demo outline. The hosted console is at https://knotrail-xlayer.vercel.app/.

The testnet build covers the shop, bounty/DAO, local agent, on-chain Range quote denials, public ledger and policy vault. A complete dry run of the **official** TapeOut path on an Anvil fork of X Layer mainnet at block 77,781,299 succeeded: BEM approval, seven-NAND mint, circuit tapeout as ID 5, vault deploy, denied and permitted previews, a 0.01 OKB payment and owner pause. The same path then ran on X Layer mainnet on 2026-12-07 (circuit #5, scaled-down caps); the receipts are in `deployments/xlayer-mainnet.json`. The event page lists a **provisional** deadline of **2026-12-07 23:59 UTC**.

This is a hackathon prototype, not a security audit or a production treasury system. The owner can withdraw the vault's entire balance, so the trust model assumes the owner wallet is secure. The 24-hour budget is a rolling fixed window starting at deployment or the first spend after the previous window expires; it is not a continuously sliding sum.
