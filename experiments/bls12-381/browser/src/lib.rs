//! One worker, one instance, one proof. No filesystem or network imports.
#![cfg(target_arch = "wasm32")]

use rand::rngs::OsRng;
use serde_json::{json, Value};
use std::cell::RefCell;
use zyronix_bls_prover::{atlas, decode_key_for_shape, parse_field, verifying_key};

extern "C" {
    fn random_fill(ptr: *mut u8, len: usize);
}

fn random(bytes: &mut [u8]) -> Result<(), getrandom::Error> {
    // The host fills the entire slice using Web Crypto or throws, aborting this job.
    unsafe { random_fill(bytes.as_mut_ptr(), bytes.len()) };
    Ok(())
}
getrandom::register_custom_getrandom!(random);

// The prover and its hash-map dependency use different getrandom versions.
/// # Safety
/// The getrandom backend supplies a writable range of exactly len bytes.
#[no_mangle]
pub unsafe fn __getrandom_v03_custom(ptr: *mut u8, len: usize) -> Result<(), getrandom4::Error> {
    unsafe { random_fill(ptr, len) };
    Ok(())
}

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    assert!(len <= 65 * 1024 * 1024);
    BUFFER.with(|buf| {
        let mut data = buf.borrow_mut();
        data.resize(len, 0);
        data.as_mut_ptr()
    })
}

fn generate(data: &[u8], split: usize, minimum: u32) -> Result<Value, &'static str> {
    if split > 128 * 1024 || split + 64 > data.len() || !(1..=16).contains(&minimum) {
        return Err("Invalid witness length or minimum");
    }
    let witness: atlas::AtlasWitness =
        serde_json::from_slice(&data[..split]).map_err(|_| "Invalid Atlas16 witness")?;
    let context = std::str::from_utf8(&data[split..split + 64]).map_err(|_| "Invalid context")?;
    let context = parse_field(context)?;
    let shape = atlas::constraint_counts().map_err(|_| "Cannot determine circuit shape")?;
    let size = |name: &str| shape[name].as_u64().unwrap() as usize;
    let key = decode_key_for_shape(
        &data[split + 64..],
        size("instance_variables"),
        size("witness_variables"),
        size("constraints"),
    )
    .map_err(|_| "Invalid Atlas16 proving key")?;
    let proof = atlas::prove(&key, &witness, context, minimum, &mut OsRng)
        .map_err(|_| "Proof failed. Check the witness, key and requested threshold")?;
    let mut evaluation = json!(proof);
    let fields = evaluation.as_object_mut().unwrap();
    fields.remove("curve");
    fields.remove("relation");
    Ok(json!({
        "curve": "bls12-381", "relation": atlas::RELATION,
        "key": verifying_key(&key), "evaluation": evaluation
    }))
}

#[no_mangle]
pub extern "C" fn prove(split: usize, minimum: u32) -> usize {
    BUFFER.with(|buf| {
        let mut data = buf.borrow_mut();
        let result =
            generate(&data, split, minimum).unwrap_or_else(|error| json!({"error": error}));
        data.fill(0);
        data.clear();
        serde_json::to_writer(&mut *data, &result).unwrap();
        data.len()
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with(|buf| buf.borrow().as_ptr())
}
