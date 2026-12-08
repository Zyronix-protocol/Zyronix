use ark_bls12_381::Bls12_381;
use ark_groth16::ProvingKey;
use ark_serialize::CanonicalDeserialize;

// Arkworks reserves vector capacity from serialized length prefixes before reading the
// elements. Check the selected circuit's exact layout before passing untrusted bytes to it.
pub fn decode_key_for_shape(
    mut bytes: &[u8],
    instances: usize,
    witnesses: usize,
    constraints: usize,
) -> Result<ProvingKey<Bls12_381>, Box<dyn std::error::Error>> {
    const G1: usize = 48;
    const G2: usize = 96;
    let variables = instances + witnesses;
    let domain = (constraints + instances).next_power_of_two();
    let compressed = bytes;
    bytes = bytes
        .get(G1 + 3 * G2..)
        .ok_or("truncated proving-key header")?;
    bytes = check_vector(bytes, instances, G1)?;
    bytes = bytes.get(2 * G1..).ok_or("truncated proving-key points")?;
    for (length, width) in [
        (variables, G1),
        (variables, G1),
        (variables, G2),
        (domain - 1, G1),
        (witnesses, G1),
    ] {
        bytes = check_vector(bytes, length, width)?;
    }
    if !bytes.is_empty() {
        return Err("trailing bytes after proving key".into());
    }
    Ok(ProvingKey::<Bls12_381>::deserialize_compressed(compressed)?)
}

fn check_vector(
    bytes: &[u8],
    length: usize,
    width: usize,
) -> Result<&[u8], Box<dyn std::error::Error>> {
    let (prefix, elements) = bytes.split_at_checked(8).ok_or("truncated key vector")?;
    if prefix != (length as u64).to_le_bytes() {
        return Err("proving key shape differs from selected relation".into());
    }
    Ok(elements
        .get(length * width..)
        .ok_or("truncated proving-key vector")?)
}
