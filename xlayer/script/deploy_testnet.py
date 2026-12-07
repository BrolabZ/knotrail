#!/usr/bin/env python3
"""Deploy the reference processor and policy vault to X Layer testnet.

Only chain 1952 is accepted. The local testnet-only keystore stays outside Git.
This is a TapeOut-format rehearsal, not a genuine TapeOut circuit mint.
"""

import argparse
import json
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
LOCAL = ROOT / "xlayer" / ".local"
ZERO = "0x0000000000000000000000000000000000000000"


def run(*args: str) -> str:
    result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, check=False)
    if result.returncode:
        raise RuntimeError(f"{' '.join(args[:3])} failed: {result.stderr.strip()[:800]}")
    return result.stdout.strip()


def wait_for_code(address: str, rpc: str) -> None:
    for _ in range(20):
        if run("cast", "code", address, "--rpc-url", rpc) != "0x":
            return
        time.sleep(1)
    raise RuntimeError(f"Deployment transaction has not produced code at {address} yet. Check its receipt before retrying.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rpc", default="https://testrpc.xlayer.tech/terigon")
    parser.add_argument("--factory", help="Resume from an already deployed testnet reference factory")
    parser.add_argument("--output", type=pathlib.Path, default=LOCAL / "testnet-deployment.json")
    parser.add_argument("--web-env", type=pathlib.Path, default=ROOT / "xlayer" / "web" / ".env.testnet")
    args = parser.parse_args()

    if run("cast", "chain-id", "--rpc-url", args.rpc) != "1952":
        raise RuntimeError("Refusing to deploy: RPC is not X Layer testnet (chain 1952).")
    if args.output.exists():
        raise RuntimeError(f"Refusing to overwrite existing deployment: {args.output}")
    keystores = [p for p in LOCAL.iterdir() if p.is_file() and re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", p.name
    )]
    if len(keystores) != 1 or not (LOCAL / "testnet-wallet.password").exists():
        raise RuntimeError("Expected one testnet keystore and its password file in xlayer/.local.")
    key = keystores[0]
    password = LOCAL / "testnet-wallet.password"
    wallet = run("cast", "wallet", "address", "--keystore", str(key), "--password-file", str(password))
    agent_file = LOCAL / "agent" / "agent.address"
    agent = agent_file.read_text().strip() if agent_file.exists() else wallet
    balance = int(run("cast", "balance", wallet, "--rpc-url", args.rpc).split()[0])
    if balance == 0:
        print(f"Testnet wallet {wallet} has no test OKB.")
        print("Fund it at https://web3.okx.com/xlayer/faucet/xlayerfaucet, then rerun.")
        return 2

    signer = ("--keystore", str(key), "--password-file", str(password), "--rpc-url", args.rpc, "--json")
    if args.factory:
        factory_result = {"deployedTo": args.factory, "transactionHash": None}
    else:
        factory_result = json.loads(run(
            "forge", "create", "--root", "xlayer", "src/TestnetTapeAdapter.sol:TestnetTapeFactory", *signer
        ))
    factory = factory_result["deployedTo"]
    print(f"Factory submitted: {factory} (tx {factory_result['transactionHash']})", flush=True)
    wait_for_code(factory, args.rpc)
    processor = run("cast", "call", factory, "processor()(address)", "--rpc-url", args.rpc).split()[0]
    wait_for_code(processor, args.rpc)
    vault_result = json.loads(run(
        "forge", "create", "--root", "xlayer", "src/TapePolicyVault.sol:TapePolicyVault",
        "--constructor-args", factory, processor, "1", ZERO, agent, wallet, "2",
        "20000000000000000", "5000000000000000", "50000000000000000", *signer
    ))
    vault = vault_result["deployedTo"]
    wait_for_code(vault, args.rpc)
    result = {
        "chainId": 1952,
        "rpc": args.rpc,
        "deployerOwner": wallet,
        "agent": agent,
        "initialPayee": wallet,
        "factory": factory,
        "processor": processor,
        "circuitId": 1,
        "vault": vault,
        "factoryTx": factory_result["transactionHash"],
        "vaultTx": vault_result["transactionHash"],
        "officialTapeOut": False,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    args.web_env.parent.mkdir(parents=True, exist_ok=True)
    args.web_env.write_text(f"VITE_VAULT_ADDRESS={vault}\nVITE_CHAIN_ID=1952\nVITE_RPC_URL={args.rpc}\n")
    print(json.dumps(result, indent=2))
    print(f"Wrote console config: {args.web_env}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, ValueError, KeyError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
