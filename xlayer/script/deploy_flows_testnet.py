#!/usr/bin/env python3
"""Deploy the shop, bounty board and 2-of-3 DAO on X Layer testnet only.

State is saved after each transaction so a failed RPC step can be resumed without
deploying duplicate contracts. This script never reads or prints a raw private key.
"""

import argparse
import json
import pathlib
import re
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
LOCAL = ROOT / "xlayer" / ".local"
PUBLIC = ROOT / "xlayer" / "deployments" / "xlayer-testnet.json"


def command(*args: str) -> str:
    result = subprocess.run(args, cwd=ROOT, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(result.stderr.strip()[:900])
    return result.stdout.strip()


def code_exists(address: str, rpc: str) -> bool:
    return command("cast", "code", address, "--rpc-url", rpc) != "0x"


def wait_code(address: str, rpc: str) -> None:
    for _ in range(20):
        if code_exists(address, rpc):
            return
        time.sleep(1)
    raise RuntimeError(f"No code at {address}; inspect the transaction before retrying")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rpc", default="https://testrpc.xlayer.tech/terigon")
    parser.add_argument("--vault", default=json.loads(PUBLIC.read_text())["vault"])
    council_file = LOCAL / "council" / "council.address"
    parser.add_argument("--council3", default=council_file.read_text().strip() if council_file.exists() else None)
    parser.add_argument("--floor-wei", default="1000000000000000")
    parser.add_argument("--board-fund-wei", default="10000000000000000")
    parser.add_argument("--voter-fund-wei", default="1000000000000000")
    parser.add_argument("--output", type=pathlib.Path, default=LOCAL / "flows-deployment.json")
    args = parser.parse_args()
    if not args.council3:
        raise RuntimeError("Pass --council3 with a distinct third EVM voter address")
    if command("cast", "chain-id", "--rpc-url", args.rpc) != "1952":
        raise RuntimeError("Refusing to deploy outside X Layer testnet (chain 1952)")
    if not code_exists(args.vault, args.rpc):
        raise RuntimeError("Policy vault has no code on this network")
    keystores = [p for p in LOCAL.iterdir() if p.is_file() and re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", p.name
    )]
    if len(keystores) != 1:
        raise RuntimeError("Expected one owner keystore in xlayer/.local")
    signer = ("--keystore", str(keystores[0]), "--password-file", str(LOCAL / "testnet-wallet.password"),
              "--rpc-url", args.rpc, "--json")
    owner = command("cast", "wallet", "address", "--keystore", str(keystores[0]),
                    "--password-file", str(LOCAL / "testnet-wallet.password"))
    agent = (LOCAL / "agent" / "agent.address").read_text().strip()
    council = f"[{owner},{agent},{args.council3}]"
    state = json.loads(args.output.read_text()) if args.output.exists() else {
        "chainId": 1952, "rpc": args.rpc, "owner": owner, "agent": agent,
        "council3": args.council3, "vault": args.vault,
    }
    if any(state.get(k) != v for k, v in {
        "chainId": 1952, "owner": owner, "agent": agent, "council3": args.council3, "vault": args.vault,
    }.items()):
        raise RuntimeError("Existing deployment state does not match selected wallets and vault")

    def save() -> None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(state, indent=2) + "\n")

    def deploy(name: str, contract: str, constructor: list[str]) -> str:
        if name not in state:
            output = json.loads(command("forge", "create", "--root", "xlayer", contract,
                                        "--constructor-args", *constructor, *signer))
            state[name] = output["deployedTo"]
            state[name + "Tx"] = output["transactionHash"]
            save()
            print(name, state[name], state[name + "Tx"], flush=True)
        wait_code(state[name], args.rpc)
        return state[name]

    dao = deploy("dao", "src/XLayerCouncilDAO.sol:XLayerCouncilDAO", [council])
    board = deploy("board", "src/XLayerBountyBoard.sol:XLayerBountyBoard", [dao, agent, council])
    shop = deploy("shop", "src/XLayerShop.sol:XLayerShop", [owner, agent, board, args.vault, args.floor_wei])

    def fund(name: str, to: str, amount: str) -> None:
        if name in state or int(amount) == 0:
            return
        for attempt in range(8):
            try:
                result = json.loads(command("cast", "send", to, "--value", amount, *signer))
                if result.get("status") != "0x1":
                    raise RuntimeError(f"Funding {to} failed")
                state[name] = result["transactionHash"]
                save()
                print(name, state[name], flush=True)
                return
            except RuntimeError as error:
                if "nonce too low" not in str(error) or attempt == 7:
                    raise
                time.sleep(2)

    fund("boardFundTx", board, args.board_fund_wei)
    fund("council3FundTx", args.council3, args.voter_fund_wei)
    print(f"VITE_SHOP_ADDRESS={shop}\nVITE_BOARD_ADDRESS={board}\nVITE_DAO_ADDRESS={dao}")


if __name__ == "__main__":
    main()
