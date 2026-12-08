# Experimental Core V2: BLS12-381

This is a separate supplied-key mathematical verification experiment. Not a certificate registry, production verifier or authorization oracle. The existing BN254 implementation and its Mainnet guard are unchanged; this experiment also denies verification on Stellar Mainnet.

Private witness: unsigned two-feature linear classifier, 16 ordered benchmark rows, two independent nonzero distinct salts. Public statement: model commitment, benchmark commitment, context, minimum correct (1–16), evidence. Exact count remains private. Each eight-row chunk is packed into 24 little-endian bytes, injective in Fr. Poseidon parameters are generated for BLS12-381 Fr (rate 2, capacity 1, alpha 5, eight full rounds and 57 partial rounds, skip 0), with separate domains 2011, 2012 and 2013. These parameters and constraints need independent review.

## Run

    cargo test --locked -p zyronix-bls-prover
    cargo test --locked -p zyronix-bls-verifier
    cargo build --locked -p zyronix-bls-prover
    cargo build --locked --release --target wasm32v1-none -p zyronix-bls-verifier
    ZYRONIX_BLS_WASM="$PWD/target/wasm32v1-none/release/zyronix_bls_verifier.wasm" cargo test --locked -p zyronix-bls-verifier wasm_resources -- --ignored --nocapture

The CLI supports describe, setup, commitments and prove. The evaluation JSON contains curve and relation identifiers. Finite uncompressed G1 encodes x||y (96 bytes); G2 encodes x.c1||x.c0||y.c1||y.c0 (192 bytes), each coordinate 48-byte big-endian. The verifier checks point subgroup membership, canonical scalars, key shape, threshold range and the pairing equation. A caller-supplied key does not authenticate the circuit or its setup. Malformed input may trap, and clients must fail closed.

Four initial constraint tests passed on LAUGHTER; the remote device stopped responding during the host build. The integrated branch requires CI confirmation. No deployment or production claims. Profile admission, on-chain context binding, subject certification, policy semantics, independent proof verification and ceremony review remain required.

References: [CAP-0059](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0059.md), [BN254 scope](../../docs/adr/0001-bn254-demo-scope.md).

## Independent verifier

    python3 -m venv .venv-verify
    .venv-verify/bin/python -m pip install -r experimental/core-v2/requirements.txt
    ZYRONIX_VERIFY_PYTHON="$PWD/.venv-verify/bin/python" bash experimental/core-v2/smoke.sh target/debug/zyronix-bls-prover

The smoke test generates fresh local setup and salts, a threshold proof, tests rejection of an unsatisfied threshold, and independently checks the public package with py_ecc. No private key or witness is exported from the temporary work directory. These checks await CI confirmation.
