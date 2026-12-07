#!/usr/bin/env python3
"""Build and exhaustively check the six-input TapeOut policy circuit.

Inputs, LSB first: trusted, reviewed, under trusted cap, under reviewed
cap, within rolling budget, active. Output is one allow bit.
"""
from itertools import product

GATES = [(2, 4), (3, 5), (8, 9), (10, 6), (11, 11), (12, 7), (13, 13)]
NETLIST = b"".join(b"\x00" + a.to_bytes(3, "big") + b.to_bytes(3, "big") for a, b in GATES)


def evaluate(flags: int) -> int:
    signals = [0, 1] + [(flags >> bit) & 1 for bit in range(6)]
    for a, b in GATES:
        signals.append(1 - (signals[a] & signals[b]))
    return signals[-1]


if __name__ == "__main__":
    for bits in product((0, 1), repeat=6):
        flags = sum(bit << index for index, bit in enumerate(bits))
        trusted, reviewed, trusted_cap, reviewed_cap, budget, active = bits
        expected = int(bool(active and budget and ((trusted and trusted_cap) or (reviewed and reviewed_cap))))
        assert evaluate(flags) == expected, (bits, expected)
    print("netlist=0x" + NETLIST.hex())
    print("nIn=6 nOut=1 nState=0 gates=7; all 64 input combinations passed")
