import { execFileSync } from "node:child_process";
import { mkdirSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";

const target = resolve(process.env.CARGO_TARGET_DIR ?? "experiments/bls12-381/target");
execFileSync("cargo", [
  "build", "--manifest-path", "experiments/bls12-381/Cargo.toml", "--locked",
  "--target", "wasm32-unknown-unknown", "--target-dir", target, "--release", "-p", "zyronix-atlas-browser",
], {
  stdio: "inherit",
  env: { ...process.env, CARGO_PROFILE_RELEASE_OPT_LEVEL: "3",
    CARGO_ENCODED_RUSTFLAGS: '--cfg\u001fgetrandom_backend="custom"' },
});
mkdirSync("dist/nexus", { recursive: true });
copyFileSync(resolve(target, "wasm32-unknown-unknown/release/zyronix_atlas_browser.wasm"), "dist/nexus/atlas.wasm");
