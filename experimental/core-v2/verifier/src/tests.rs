extern crate std;
use super::*;
use rand::{rngs::StdRng, SeedableRng};
use soroban_sdk::testutils::{EnvTestConfig, Ledger as _};
use zyronix_bls_prover::{
    atlas::{self, AtlasWitness, ATLAS_ROWS},
    parse_field, verifying_key, Row,
};

fn bytes<const N: usize>(e: &Env, s: &str) -> BytesN<N> {
    let mut output = [0; N];
    hex::decode_to_slice(s, &mut output).unwrap();
    BytesN::from_array(e, &output)
}

fn scalar(e: &Env, s: &str) -> U256 {
    U256::from_be_bytes(e, &bytes::<32>(e, s).into())
}

#[test]
fn genuine_threshold_and_tampered_inputs() {
    check(None);
}

#[test]
#[ignore = "requires release WASM"]
fn wasm_resources() {
    let wasm =
        std::fs::read(std::env::var_os("ZYRONIX_BLS_WASM").expect("set ZYRONIX_BLS_WASM")).unwrap();
    check(Some(&wasm));
}

fn check(wasm: Option<&[u8]>) {
    let mut e = Env::default();
    e.set_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().set_protocol_version(25);
    e.ledger().set_network_id([0x33; 32]);
    let mut rng = StdRng::seed_from_u64(41);
    let mut rows = [Row {
        features: [0, 0],
        label: false,
    }; ATLAS_ROWS];
    rows[0].label = true;
    let w = AtlasWitness {
        weights: [0, 0],
        bias: 0,
        threshold: 1,
        rows,
        model_salt: std::format!("{:064x}", 17),
        benchmark_salt: std::format!("{:064x}", 19),
    };
    let pk = atlas::setup(&mut rng).unwrap();
    let context = parse_field(&std::format!("{:064x}", 7)).unwrap();
    let v = atlas::prove(&pk, &w, context, 12, &mut rng).unwrap();
    let k = verifying_key(&pk);
    let key = Key {
        alpha: bytes(&e, &k.alpha),
        beta: bytes(&e, &k.beta),
        gamma: bytes(&e, &k.gamma),
        delta: bytes(&e, &k.delta),
        ic: Vec::from_iter(&e, k.ic.iter().map(|s| bytes(&e, s))),
    };
    let proof = Proof {
        a: bytes(&e, &v.proof.a),
        b: bytes(&e, &v.proof.b),
        c: bytes(&e, &v.proof.c),
    };
    let inputs = vec![
        &e,
        scalar(&e, &v.model_commitment),
        scalar(&e, &v.benchmark_commitment),
        scalar(&e, &v.context),
        U256::from_u32(&e, v.minimum_correct),
        scalar(&e, &v.evidence),
    ];
    let addr = match wasm {
        Some(code) => e.register(code, ()),
        None => e.register(BlsVerifier, ()),
    };
    let client = BlsVerifierClient::new(&e, &addr);
    assert!(client.verify(&key, &proof, &inputs));
    if let Some(code) = wasm {
        let resources = e.cost_estimate().resources();
        std::println!(
            "protocol=25 wasm_bytes={} verification={resources:?}",
            code.len()
        );
        assert!((1..=100_000_000).contains(&resources.instructions));
        assert!((1..=8_000_000).contains(&resources.mem_bytes));
    }
    for i in 0..5 {
        let mut changed = inputs.clone();
        changed.set(i, changed.get(i).unwrap().add(&U256::from_u32(&e, 1)));
        assert!(!client.verify(&key, &proof, &changed));
    }
    let mut changed = inputs.clone();
    changed.set(0, modulus(&e));
    assert!(!client.verify(&key, &proof, &changed));
    let mut bad = proof.clone();
    let mut identity = [0u8; 96];
    identity[0] = 0x40;
    bad.a = BytesN::from_array(&e, &identity);
    assert!(!client.verify(&key, &bad, &inputs));
    let mut non_subgroup = [0u8; 96];
    non_subgroup[95] = 2;
    bad.a = BytesN::from_array(&e, &non_subgroup);
    assert!(!matches!(
        client.try_verify(&key, &bad, &inputs),
        Ok(Ok(true))
    ));
    e.ledger().set_network_id(PUBLIC_NETWORK_ID);
    assert!(!client.verify(&key, &proof, &inputs));
    e.ledger().set_network_id([0x33; 32]);
    assert!(atlas::prove(&pk, &w, context, 16, &mut rng).is_err());
}
