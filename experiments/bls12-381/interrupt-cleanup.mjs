// Best-effort cleanup of a synthetic Testnet certificate after a later step
// fails. An explicit readback is required before reporting success.
export async function revokeInterruptedCertificate({ receipt, revoke, inspect, save }) {
  receipt.interrupted = true;
  if (!receipt.certificate || receipt.revoked_denied) {
    save();
    return;
  }
  receipt.emergency_revoke_attempted = true;
  save();
  try {
    await revoke();
    if ((await inspect()).revoked !== true) throw Error("revocation not observed");
    receipt.emergency_revoke_confirmed = true;
  } catch {
    receipt.emergency_revoke_confirmed = false;
  }
  save();
}
