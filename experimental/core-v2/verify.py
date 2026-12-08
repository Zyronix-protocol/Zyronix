"""Independent BLS12-381 Groth16 check; no key provenance or authorization."""
import argparse
import json
import re
import sys
from pathlib import Path
from py_ecc.optimized_bls12_381 import (
    FQ, FQ2, FQ12, add, multiply, neg, is_inf, is_on_curve,
    b, b2, curve_order, field_modulus, pairing, final_exponentiate,
)


def limbs(value, count, width, modulus):
    if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{%d}" % (count*width*2), value):
        raise ValueError("invalid canonical hexadecimal width")
    size = width*2
    result = [int(value[i:i+size], 16) for i in range(0, len(value), size)]
    if any(x >= modulus for x in result):
        raise ValueError("noncanonical field element")
    return result


def scalar(value):
    return limbs(value, 1, 32, curve_order)[0]


def g1(value):
    x, y = limbs(value, 2, 48, field_modulus)
    point = (FQ(x), FQ(y), FQ.one())
    if not is_on_curve(point, b) or not is_inf(multiply(point, curve_order)):
        raise ValueError("invalid G1 point or subgroup")
    return point


def g2(value):
    x1, x0, y1, y0 = limbs(value, 4, 48, field_modulus)
    point = (FQ2([x0, x1]), FQ2([y0, y1]), FQ2.one())
    if not is_on_curve(point, b2) or not is_inf(multiply(point, curve_order)):
        raise ValueError("invalid G2 point or subgroup")
    return point


def exact(obj, keys):
    if not isinstance(obj, dict) or set(obj) != set(keys):
        raise ValueError("unexpected object schema")
    return obj


def verify(key, evaluation):
    exact(key, ("alpha", "beta", "gamma", "delta", "ic"))
    exact(evaluation, ("curve", "relation", "model_commitment", "benchmark_commitment", "context",
                       "minimum_correct", "evidence", "proof"))
    if evaluation["curve"] != "BLS12-381" or evaluation["relation"] != "atlas16-bls12-381-threshold-v1":
        raise ValueError("unsupported curve or relation")
    if not isinstance(key["ic"], list) or len(key["ic"]) != 6:
        raise ValueError("expected six IC points")
    minimum = evaluation["minimum_correct"]
    if type(minimum) is not int or not 1 <= minimum <= 16:
        raise ValueError("minimum must be 1..16")
    inputs = [scalar(evaluation[k]) for k in ("model_commitment", "benchmark_commitment", "context")]
    inputs.extend([minimum, scalar(evaluation["evidence"])])
    proof = exact(evaluation["proof"], ("a", "b", "c"))
    alpha, beta, gamma, delta = g1(key["alpha"]), g2(key["beta"]), g2(key["gamma"]), g2(key["delta"])
    pa, pb, pc = g1(proof["a"]), g2(proof["b"]), g1(proof["c"])
    ic = [g1(p) for p in key["ic"]]
    acc = ic[0]
    for p, value in zip(ic[1:], inputs):
        acc = add(acc, multiply(p, value))
    result = FQ12.one()
    for q, p in ((pb, neg(pa)), (beta, alpha), (gamma, acc), (delta, pc)):
        result *= pairing(q, p, final_exponentiate=False)
    return final_exponentiate(result) == FQ12.one()


def read_json(path):
    with Path(path).open("rb") as f:
        raw = f.read(65537)
    if len(raw) > 65536:
        raise ValueError("artifact exceeds 64 KiB")
    def unique(pairs):
        result = {}
        for k, v in pairs:
            if k in result:
                raise ValueError("duplicate JSON field")
            result[k] = v
        return result
    return json.loads(raw, object_pairs_hook=unique)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("key", type=Path)
    p.add_argument("evaluation", type=Path)
    a = p.parse_args()
    try:
        valid = verify(read_json(a.key), read_json(a.evaluation))
    except (ValueError, OSError, TypeError, KeyError):
        print(json.dumps({"valid": False, "error": "malformed_artifact"}))
        return 2
    print(json.dumps({"valid": valid, "curve": "BLS12-381", "relation": "atlas16-bls12-381-threshold-v1",
                      "scope": "supplied_key_only", "on_chain": False}))
    return 0 if valid else 1


if __name__ == "__main__":
    sys.exit(main())
