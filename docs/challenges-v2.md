# Challenge protocol v2 (experimental)

A benchmark curator commits to a salted benchmark commitment before participants commit models. After the commit window closes, the curator reveals that commitment, not necessarily the raw benchmark rows. A participant must own the registered model commitment and use an AtlasThreshold admitted profile with the same curator, model and benchmark. A successful round submission atomically issues a normal subject-bound certificate and stores its association with the round. A certificate obtained outside this workflow is not a challenge submission. The normal certificate can remain valid after a round finalizes; policy validity still depends on the live registry.

```mermaid
stateDiagram-v2
    [*] --> Committing
    Committing --> Cancelled: curator before reveal deadline
    Committing --> Revealed: valid opening after commit deadline
    Committing --> Failed: reveal deadline missed
    Revealed --> Finalized: submission deadline reached
```

All windows are half-open ledger intervals: model commitment before commit_end; reveal from commit_end inclusive to reveal_end exclusive; submission after reveal and before submit_end. Anyone may finalize after the corresponding deadline. Cancellation is restricted to the curator and only before reveal. Every mutation is exact-Testnet-only. Host or storage errors deny rather than authorize. Each round allows one immutable model commitment and one successful submission per subject.

Seal: SHA-256 of Soroban XDR tuple (ZSEALV2, network ID, verifier contract, curator, round_salt, commit_end, reveal_end, submit_end, benchmark_commitment, opening). Use independent random nonzero 32-byte round salt and opening; do not publish the opening before reveal. The round ID hashes (ZROUNDV2, config). The submission nonce hashes (ZCHALV2, network ID, verifier contract, round ID, subject). Fetch challenge_nonce and then context(profile, subject, nonce) before proving; a proof from a different round cannot satisfy the recomputed context. Ordinary issuance of the same nonce before submission can prevent that subject from using it again; do not submit a challenge proof through the ordinary certification endpoint.

The curator may know the dataset earlier, collude, withhold reveal or choose biased labels. This protocol only enforces commitment order and the admitted relation. The prover still needs access to the private rows. Public ledger data includes participants, salted commitments, round timings and the proven threshold. Repeated threshold claims can leak information. No production privacy, fairness or setup guarantees. Use synthetic data only. Persistent entries are extended through the submission deadline, subject to network limits. Archived records require restoration; lack of a record never grants authorization. The [local archival exercise](storage-maintenance.md#exercise-core-v2-archival-recovery-locally) verifies renewal and restoration on protocol 30.

Tests exercise real Atlas proof issuance, wrong opening, wrong profile, missing authorization, duplicate submission, cross-round replay, cancellation, late registration, missed reveal, finalization and wrong network. Run in experiments/bls12-381: cargo test --locked --test challenge.

## Run the challenge lifecycle on Stellar Testnet

From the repository root, run `npm ci --ignore-scripts` and `npm run build`. From `experiments/bls12-381` in a clean checkout, run:

```sh
cargo build --locked --release --target wasm32v1-none --lib
cargo build --locked -p zyronix-bls-prover
node testnet-demo.mjs target/wasm32v1-none/release/zyronix_bls_experiment.wasm \
  target/debug/zyronix-bls-prover /tmp/new-zyronix-challenge "$(git rev-parse HEAD)" --challenge
python3 -m pip install -r requirements.txt
python3 verify.py /tmp/new-zyronix-challenge/vector.json atlas16-bls12-381-threshold-v1
```

Choose a new private directory for each run. The script checks the RPC network, creates one in-memory signer, and obtains Testnet XLM from Friendbot. The signer plays curator, developer and issuer administrator for this synthetic exercise. The script uses the TypeScript SDK to build unsigned operations, checks simulation and fees before signing, and waits for actual ledgers before revealing and finalizing both rounds. It submits one proof and checks the certificate and result against live contract state. The second round checks that a proof bound to the first round is denied. Additional simulations check missing authorization, wrong openings and subjects, duplicate submissions and late operations.

The public `receipt.json` records the build revision, WASM digest, transaction hashes, ledger sequences, simulated instructions, prepared fee ceilings and charged fees. `vector.json` is the public proof package. Keep the separate witness and development proving key private. A run takes several minutes and depends on Testnet RPC, Friendbot and ledger progression.

## Observed Testnet run

A synthetic Atlas16 challenge completed on Stellar Testnet protocol 30 on 13 December 2026. The first round issued a certificate at ledger 6,230,788 and finalized at ledger 6,230,813. The replay round finalized without a submission at ledger 6,230,814. The proof submit simulation used 68,548,194 instructions and the confirmed transaction charged 248,593 stroops. The receipt records the pinned Rust 1.94.0 build, issuer address, WASM SHA-256 and each transaction. Python's independent py_ecc verifier accepted the published proof under its supplied key. The run used one ephemeral account for multiple roles and a development setup.

- [Public receipt](deployments/bls-challenge-testnet.json)
- [Public proof package](../tools/verify/fixtures/bls-challenge-testnet/vector.json)
- [Challenge submission](https://stellar.expert/explorer/testnet/tx/b2c8852005f64439d419fc6d8c177a749bc713bd6e7571ff7c92545bfcdd4340)
- [Challenge finalization](https://stellar.expert/explorer/testnet/tx/1794ed2ad5cea13321dfdd626990c4c9b7aa16f44b0b04727f468f7d89ef5367)

The simulated denials include an unauthorized commitment, a wrong opening, a wrong subject, a cross-round proof, a duplicate submission, and late commitment and submission. Testnet resets or archival can make the historical records unavailable. The receipt gives deployment evidence. Current authorization requires the pinned issuer's live certificate and policy checks.

## Studio

The `/#challenges` view runs these transitions on Stellar Testnet. It is experimental and uses the development setup described above, so use synthetic data. Supply an issuer address and WASM hash you obtained independently; the view checks them against the live contract before it reads or simulates.

- **Inspect** shows the recorded phase, the deadlines against the latest ledger, the curator and, for a subject, the committed model, nonce and result. Only transitions that the phase, ledger and source account allow are offered, with a reason for each of the others. Deadlines are compared with the next ledger, and the contract remains the final check.
- **Create** computes the seal and round ID on the device. Save the benchmark commitment and opening yourself. Studio does not store them, and leaving the view clears them.
- **Reveal** checks the pair against the seal locally before sending anything. Preparing the transaction then sends both values to the Testnet RPC for simulation, even if you never submit.
- **Submit** takes a public Atlas16 proof file only. The view checks its encoding, its context against this round's nonce, the admitted profile and the proof under its supplied key before simulating the submission. The threshold is a benchmark result, not live inference.

A simulation authorizes and submits nothing. The view shows the unsigned envelope, and signing with Freighter is a separate confirmation that rechecks the pin and the round first.

### Author a model and benchmark

**Create commitments on this device**, at the bottom of the view, turns private inputs into the commitments that the round forms need. It makes no network request.

1. Type the two weights, bias and decision threshold, paste the benchmark, or load a file. Every value is a whole number from 0 to 255. The benchmark is the header `x0,x1,label` and exactly 16 ordered rows with label 0 or 1. The panel reads the same `model.json` and CSV as [tools/ml](../tools/ml/README.md); try [model.json](../examples/ml/model.json) and [atlas16.csv](../examples/ml/atlas16.csv). A curator can enter only the benchmark and a participant only the model.
2. **Create commitments** draws an independent random salt for each part and computes the [Core V2](core-v2-integration.md) Atlas16 commitments. With both parts it also shows the local score, which is not a proof.
3. **Download private file** saves the inputs and salts. Studio offers the commitments to the round forms only after this, because a lost salt cannot be recovered. With both parts, the file is the witness that `zyronix-bls-prover` accepts. Load it again to recreate the same commitments. Editing a part discards that part's salt.
4. **Use the benchmark in a new round** or **Use the model in a commit** fills the matching form. Simulation, review and signing stay separate steps.

The benchmark commitment stays hidden in the panel because the round publishes it only at the reveal. Leaving the view, **Clear this panel** and the privacy page remove the inputs, salts and commitments from the page. They cannot erase browser memory or a downloaded file, which is not encrypted. The JavaScript arithmetic is not constant time. Its hash is checked against the Poseidon authors' vector, recorded Testnet evidence and values from the [Python reference](../experiments/bls12-381/poseidon.py) and Rust prover. A commitment does not show that a benchmark is fair or that a model is any good. Studio does not generate Atlas16 proofs or admit profiles: use the prover and [issue #73](https://github.com/Zyronix-protocol/Zyronix/issues/73) for those.

### Limits

The source account must be the curator or subject that authorizes the call. Contract addresses and separately signed Soroban authorization entries are not supported. Archived entries are reported and not restored. A submission needs an admitted profile; Studio does not admit profiles.
