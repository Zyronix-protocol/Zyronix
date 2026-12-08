#![no_std]
//! Experimental mathematical verifier. No registry, certificate or production trust.
use soroban_sdk::{
    contract, contractimpl, contracttype,
    crypto::bls12_381::{Fr, G1Affine, G2Affine},
    vec, BytesN, Env, Vec, U256,
};

#[contracttype]
#[derive(Clone)]
pub struct Key {
    pub alpha: BytesN<96>,
    pub beta: BytesN<192>,
    pub gamma: BytesN<192>,
    pub delta: BytesN<192>,
    pub ic: Vec<BytesN<96>>,
}

#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: BytesN<96>,
    pub b: BytesN<192>,
    pub c: BytesN<96>,
}

fn modulus(e: &Env) -> U256 {
    U256::from_parts(
        e,
        0x73eda753299d7d48,
        0x3339d80809a1d805,
        0x53bda402fffe5bfe,
        0xffffffff00000001,
    )
}

fn g1(e: &Env, p: BytesN<96>) -> Option<G1Affine> {
    if p.get(0)? & 0xe0 != 0 {
        return None;
    }
    let point = G1Affine::from_bytes(p);
    e.crypto()
        .bls12_381()
        .g1_is_in_subgroup(&point)
        .then_some(point)
}

fn g2(e: &Env, p: BytesN<192>) -> Option<G2Affine> {
    if p.get(0)? & 0xe0 != 0 {
        return None;
    }
    let point = G2Affine::from_bytes(p);
    e.crypto()
        .bls12_381()
        .g2_is_in_subgroup(&point)
        .then_some(point)
}

const PUBLIC_NETWORK_ID: [u8; 32] = [
    0x7a, 0xc3, 0x39, 0x97, 0x54, 0x4e, 0x31, 0x75, 0xd2, 0x66, 0xbd, 0x02, 0x24, 0x39, 0xb2, 0x2c,
    0xdb, 0x16, 0x50, 0x8c, 0x01, 0x16, 0x3f, 0x26, 0xe5, 0xcb, 0x2a, 0x3e, 0x10, 0x45, 0xa9, 0x79,
];

#[contract]
pub struct BlsVerifier;

#[contractimpl]
impl BlsVerifier {
    /// Checks a supplied key and proof only. Never use as a certificate oracle.
    /// Malformed points may trap at the host; callers must fail closed.
    pub fn verify(env: Env, key: Key, proof: Proof, inputs: Vec<U256>) -> bool {
        if env.ledger().network_id() == BytesN::from_array(&env, &PUBLIC_NETWORK_ID) {
            return false;
        }
        Self::check(&env, key, proof, inputs).unwrap_or(false)
    }
}

impl BlsVerifier {
    fn check(e: &Env, key: Key, proof: Proof, inputs: Vec<U256>) -> Option<bool> {
        if inputs.len() != 5 || key.ic.len() != 6 {
            return None;
        }
        let r = modulus(e);
        if inputs.iter().any(|v| v >= r) {
            return None;
        }
        let minimum = inputs.get(3)?;
        if minimum < U256::from_u32(e, 1) || minimum > U256::from_u32(e, 16) {
            return None;
        }
        let bls = e.crypto().bls12_381();
        let alpha = g1(e, key.alpha)?;
        let beta = g2(e, key.beta)?;
        let gamma = g2(e, key.gamma)?;
        let delta = g2(e, key.delta)?;
        let a = g1(e, proof.a)?;
        let b = g2(e, proof.b)?;
        let c = g1(e, proof.c)?;
        let mut points = Vec::new(e);
        let mut scalars = Vec::new(e);
        scalars.push_back(Fr::from_u256(U256::from_u32(e, 1)));
        for x in inputs {
            scalars.push_back(Fr::from_u256(x));
        }
        for p in key.ic {
            points.push_back(g1(e, p)?);
        }
        let acc = bls.g1_msm(points, scalars);
        let neg_a = bls.g1_mul(&a, &Fr::from_u256(r.sub(&U256::from_u32(e, 1))));
        Some(bls.pairing_check(
            vec![e, neg_a, alpha, acc, c],
            vec![e, b, beta, gamma, delta],
        ))
    }
}

#[cfg(test)]
mod tests;
