#!/usr/bin/env bash
set -euo pipefail
: "${1:?usage: bash experimental/core-v2/smoke.sh PATH_TO_BLS_PROVER}"
prover="$(realpath "$1")"
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
python3 - "$work/witness.secret" <<'PY'
import json,secrets,sys
r=0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001
a,b=secrets.randbelow(r-1)+1,secrets.randbelow(r-1)+1
while a==b: b=secrets.randbelow(r-1)+1
rows=[{"features":[0,0],"label":False} for _ in range(16)]
rows[0]["label"]=True
with open(sys.argv[1],"x") as f:
    json.dump({"weights":[0,0],"bias":0,"threshold":1,"rows":rows,
               "model_salt":f"{a:064x}","benchmark_salt":f"{b:064x}"},f)
PY
"$prover" setup "$work/key.secret" > "$work/vk.json"
"$prover" commitments "$work/witness.secret" > "$work/commitments.json"
"$prover" prove "$work/key.secret" "$work/witness.secret" "$(printf '%064d' 1)" 12 > "$work/evaluation.json"
python3 - "$work" <<'PY'
import json,pathlib,sys
p=pathlib.Path(sys.argv[1]); e=json.loads((p/"evaluation.json").read_text())
assert e["minimum_correct"]==12 and "score" not in e
assert e["curve"]=="BLS12-381" and e["relation"]=="atlas16-bls12-381-threshold-v1"
assert all(e[k]==v for k,v in json.loads((p/"commitments.json").read_text()).items())
assert {k:len(v) for k,v in e["proof"].items()}=={"a":192,"b":384,"c":192}
PY
if "$prover" prove "$work/key.secret" "$work/witness.secret" "$(printf '%064d' 1)" 16 >/dev/null 2>&1; then
  echo "ERROR: unsatisfied threshold accepted" >&2
  exit 1
fi
if [ -n "${ZYRONIX_VERIFY_PYTHON:-}" ]; then
  "$ZYRONIX_VERIFY_PYTHON" verify.py "$work/vk.json" "$work/evaluation.json"
  ZYRONIX_BLS_VECTOR_DIR="$work" "$ZYRONIX_VERIFY_PYTHON" -m unittest discover -s . -p test_verify.py -v
fi
"$prover" describe
echo "BLS12-381 threshold smoke passed."
