import copy
import os
import unittest
from pathlib import Path
from verify import verify, read_json, g1, g2, scalar
from py_ecc.optimized_bls12_381 import field_modulus, curve_order

BASE = Path(os.environ["ZYRONIX_BLS_VECTOR_DIR"])
def hex32(n): return f"{n:064x}"


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = read_json(BASE/"vk.json")
        cls.e = read_json(BASE/"evaluation.json")

    def test_actual_proof(self):
        self.assertTrue(verify(self.key, self.e))
        self.assertNotIn("score", self.e)

    def test_all_public_inputs(self):
        for k in ("model_commitment", "benchmark_commitment", "context", "evidence"):
            changed = dict(self.e, **{k: hex32((int(self.e[k],16)+1)%curve_order)})
            self.assertFalse(verify(self.key, changed), k)
        self.assertFalse(verify(self.key, dict(self.e, minimum_correct=13)))

    def test_wrong_key(self):
        k = copy.deepcopy(self.key)
        k["ic"][1], k["ic"][2] = k["ic"][2], k["ic"][1]
        self.assertFalse(verify(k, self.e))

    def test_flags_width_and_fields(self):
        for p in ("00"*96, "40"+"00"*95, "00"*64, f"{field_modulus:096x}"+"00"*48):
            with self.assertRaises(ValueError): g1(p)
        for p in ("00"*192, "40"+"00"*191, "00"*128):
            with self.assertRaises(ValueError): g2(p)
        with self.assertRaises(ValueError): scalar(hex32(curve_order))
        with self.assertRaisesRegex(ValueError,"subgroup"): g1("00"*48+f"{2:096x}")

    def test_relation_and_bounds(self):
        for m in (0,17,True):
            with self.assertRaises(ValueError): verify(self.key,dict(self.e,minimum_correct=m))
        with self.assertRaises(ValueError): verify(self.key,dict(self.e,score=12))
        for change in ({"curve":"BN254"},{"relation":"atlas16-threshold-v1"}):
            with self.assertRaises(ValueError): verify(self.key,dict(self.e,**change))


if __name__=="__main__": unittest.main()
