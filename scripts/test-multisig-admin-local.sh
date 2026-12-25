#!/usr/bin/env bash
# Run the multi-signature administrator drill on a disposable loopback chain from a
# stellar/quickstart image that is already on this machine. Nothing is pulled.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 1 ]]; then
  printf 'Usage: %s NEW_PUBLIC_DIRECTORY\n' "$0" >&2
  exit 2
fi
destination="$(realpath -m "$1")"
image="${ZYRONIX_QUICKSTART_IMAGE:-docker.io/stellar/quickstart:latest}"
docker="$(command -v docker || command -v podman)"
"$docker" image inspect "$image" >/dev/null 2>&1 || { printf 'Image %s is not installed\n' "$image" >&2; exit 1; }

target="${CARGO_TARGET_DIR:-experiments/bls12-381/target}"
[[ "$target" = /* ]] || target="$PWD/$target"
cargo build --manifest-path experiments/bls12-381/Cargo.toml --target-dir "$target" --release --target wasm32v1-none --locked --lib
cargo build --manifest-path experiments/bls12-381/Cargo.toml --target-dir "$target" --locked -p zyronix-bls-prover
npm run --silent build

name="zyronix-multisig-$$"
trap '"$docker" rm -f "$name" >/dev/null 2>&1 || true' EXIT
# The contract accepts only the Testnet network ID, so the isolated chain borrows its passphrase.
"$docker" run -d --rm --pull=never --name "$name" -p 127.0.0.1::8000 \
  -e NETWORK_PASSPHRASE='Test SDF Network ; September 2015' \
  "$image" --local --limits testnet --enable core,rpc >/dev/null
port="$("$docker" port "$name" 8000/tcp | head -1 | sed 's/.*://')"
export ZYRONIX_RPC_URL="http://127.0.0.1:$port/rpc"

healthy() {
  curl --noproxy '*' -fsS --max-time 3 -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$ZYRONIX_RPC_URL" 2>/dev/null | grep -q '"healthy"'
}
# The network limits are applied by an upgrade shortly after the chain starts.
# The image reports two upgrades: one enabling the change, then the Testnet limits.
limits_applied() { (($("$docker" logs "$name" 2>&1 | grep -c 'upgrades: soroban config done') >= 2)); }
for ((attempt = 0; attempt < 300; attempt++)); do
  if healthy && limits_applied; then break; fi
  sleep 1
done
healthy && limits_applied || { printf 'Local chain did not become ready\n' >&2; "$docker" logs "$name" 2>&1 | tail -20 >&2; exit 1; }

sleep 10 # The last upgrade takes effect at a following ledger close.
CARGO_TARGET_DIR="$target" node experiments/bls12-381/multisig-admin.mjs "$destination"
node experiments/bls12-381/validate-multisig-admin.mjs "$destination/receipt.json" --rpc
