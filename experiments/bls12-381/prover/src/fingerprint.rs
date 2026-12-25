//! Circuit identity: a digest of the finalized R1CS matrices that Groth16 setup uses.
use super::*;
use ark_ff::Zero;
use ark_relations::r1cs::{ConstraintSystem, Matrix, OptimizationGoal, SynthesisMode};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const DOMAIN: &[u8] = b"zyronix/r1cs/bls12-381/libsnark/v1\0";

/// Counts and matrix digest of a circuit. Assigned values never enter the matrices, so any
/// witness of the relation gives the same result.
pub(crate) fn describe(
    relation: &str,
    circuit: impl ConstraintSynthesizer<Fr>,
) -> Result<serde_json::Value, SynthesisError> {
    let cs = ConstraintSystem::new_ref();
    cs.set_optimization_goal(OptimizationGoal::Constraints);
    cs.set_mode(SynthesisMode::Setup);
    circuit.generate_constraints(cs.clone())?;
    cs.finalize();
    let m = cs.to_matrices().ok_or(SynthesisError::AssignmentMissing)?;
    let mut hash = Sha256::new();
    hash.update(DOMAIN);
    for count in [
        m.num_instance_variables,
        m.num_witness_variables,
        m.num_constraints,
    ] {
        hash.update((count as u64).to_be_bytes());
    }
    for matrix in [&m.a, &m.b, &m.c] {
        hash_matrix(matrix, &mut hash);
    }
    Ok(serde_json::json!({
        "relation": relation,
        "constraints": m.num_constraints,
        "instance_variables": m.num_instance_variables,
        "witness_variables": m.num_witness_variables,
        "matrix_sha256": hex::encode(hash.finalize()),
    }))
}

/// Rows in constraint order. Each row lists its nonzero coefficients by ascending column.
fn hash_matrix(matrix: &Matrix<Fr>, hash: &mut Sha256) {
    for row in matrix {
        let mut coefficients = BTreeMap::<usize, Fr>::new();
        for &(coefficient, column) in row {
            *coefficients.entry(column).or_default() += coefficient;
        }
        coefficients.retain(|_, coefficient| !coefficient.is_zero());
        hash.update((coefficients.len() as u64).to_be_bytes());
        for (column, coefficient) in coefficients {
            hash.update((column as u64).to_be_bytes());
            hash.update(coefficient.into_bigint().to_bytes_be());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `value * value = output`, with a constant that changes no counts.
    struct Square(u64, u64);
    impl ConstraintSynthesizer<Fr> for Square {
        fn generate_constraints(self, cs: ConstraintSystemRef<Fr>) -> Result<(), SynthesisError> {
            let value = FpVar::new_witness(cs.clone(), || Ok(Fr::from(self.0)))?;
            let output = FpVar::new_input(cs, || Ok(Fr::from(self.0 * self.0)))?;
            (&value * &value * Fr::from(self.1)).enforce_equal(&(output * Fr::from(self.1)))
        }
    }

    #[test]
    fn digest_depends_on_coefficients_and_not_on_the_witness() {
        let [a, other_witness, other_constant] =
            [Square(3, 1), Square(5, 1), Square(3, 2)].map(|c| describe("test", c).unwrap());
        assert_eq!(a, other_witness);
        assert_eq!(a["constraints"], other_constant["constraints"]);
        assert_eq!(a["witness_variables"], other_constant["witness_variables"]);
        assert_ne!(a["matrix_sha256"], other_constant["matrix_sha256"]);
    }
}
