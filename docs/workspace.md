# Zyronix developer workspace

The browser workspace contains thirteen routes: overview, studio, verify, registry, dashboard, core-v2, challenges, artifacts, passports, delegation, history, account and privacy. The [challenges view](challenges-v2.md#studio) prepares experimental Core V2 round transitions on Testnet. The existing reference proof/signing workflow is preserved. The dashboard explicitly distinguishes recorded receipt data from live RPC reads and does not evaluate policy. A Freighter account selection is memory-only wallet access, not a login session or authorization.

## Run

    npm ci --ignore-scripts
    npm run site:build
    python3 -m http.server 3001 --bind 127.0.0.1 --directory dist/site

To enable indexed history, initialize an index following [the indexer guide](../services/indexer/README.md), then use the combined loopback server instead:

    python3 services/indexer/api.py --db /path/to/events.db --site dist/site --port 3001

Open http://127.0.0.1:3001/#history. The backend serves only generated assets and the read-only API, denies traversal and escaping symlinks, and does not expose the database. This is local development infrastructure, not an internet-facing authenticated API. The history view reads bounded pages of twenty events from the same origin, displays the contract/network/coverage/gap, and never substitutes indexed data for a policy check. Without a running index service it shows an unavailable state.

## Public artifact inspector

Select the expected relation independently, then choose public vk.json and evaluation.json. The existing SDK checks canonical field sizes, key shape and metric semantics. Tagged BLS threshold evaluations must agree with the selected relation. This accepts encoding only; no pairing or provenance decision is made. The browser JSON decoder uses ordinary JSON.parse; duplicate keys are not separately rejected. Treat all artifacts as untrusted and verify with the appropriate independent cryptographic tool before relying on them.

## Privacy

Wallet access uses Freighter on Testnet; signing remains explicit and independently checks the selected account and network. No server sessions, passwords or signing keys are requested. The privacy page clears challenge secrets and reviews, selected file controls, proof output, unsigned transaction state, local account and artifact display. This is not guaranteed memory erasure or wallet permission revocation. Public blockchain history cannot be erased by the browser. Use synthetic data with legacy BN254 and unreviewed BLS experiments.

## Next gates

Versioned BLS certification, challenge and agent contracts; actual public deployment of the expanded workspace; full browser accessibility/end-to-end checks; authenticated optional organization workspace with replay-resistant signed challenges; database migrations and operational monitoring. Do not claim these planned capabilities are implemented.
