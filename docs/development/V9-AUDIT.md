# V9 repository implementation matrix

Audit baseline: `558e5d380dcc8bfb413e840ca94a42be5196126e` (2026-12-29). This matrix records the inspected repository state and the P0 public-surface work in this checkout. It is not a claim that the full V9 objective is complete.

| Surface / capability | Existing evidence | V9 gap | Current acceptance boundary |
| --- | --- | --- | --- |
| Public website | Static browser workspace and published Testnet evidence | Product explanation split across tools; limited technical narrative | Home, How it works, Stellar, Soroban, Solutions, Privacy, Network evidence and Developers routes link to real code/docs and label experimental scope |
| Workspace | Real browser proof generation, proof import, certificate reads, transaction preparation/signing, Core V2 and Connect flows | Local Nexus supports scoped projects, versioned records and evaluation drafts. The public website lacks the persistent service | Existing 14 hash routes and cryptographic flows remain; four-row commitment comparison available by file. Guided certification still pending |
| Nexus | Local authentication, organizations, projects, membership, agent metadata, tenant-scoped model/benchmark metadata and immutable versions | No externally deployed persistent service; draft execution and guided proof/certification lifecycle incomplete | SQLite needs persistent local filesystem and same-origin HTTPS; no serverless deployment |
| Public explorer | Direct reads and existing indexed historical evidence | Coverage and current state are separate; unavailable records and gaps need continued validation | Explorer stays the independent public evidence entry; index history is never authorization |
| Testnet evidence | V8.6 receipt records synthetic Atlas16 certificate, gate acceptance and later revocation | Current state depends on Testnet RPC; development setup and historical principals are not reviewed trust anchors | New Network page queries current state and recorded transaction status separately, with independent source pins and fail-closed error text |
| SDK, CLI and MCP | TypeScript, Python, Rust, CLI and read-only MCP packages plus Connect conformance | External integrations and wallet-extension acceptance unconfirmed; Connect security issues remain tracked | Developer portal links to existing quickstart and package sources; no fictional integrations |
| Operations | Local Nexus/indexer backup and deployment runbooks | No persistent hosted Nexus/indexer service or external recovery run | Preserve architecture; deployable service and operational gates remain before public authenticated workspace |
| Independent reviews | Release reproducibility workflows and negative tests exist | Circuit/setup/governance and independent cryptographic review remain | Never describe descriptor hashes as ceremony verification; no production or Mainnet claim |

## Repository and baseline checks

- Checkout and `upstream/main` both identified reviewed baseline `558e5d380dcc8bfb413e840ca94a42be5196126e` before edits.
- Existing open issue search found relevant work already tracked, including #84 wallet authentication and #72 browser accessibility. No duplicate issue is proposed by this P0 slice.
- Before P0 edits: `cargo test --workspace --locked`, `npm test`, `npm run explorer:build`, Python SDK tests (37) and Nexus tests (16) passed. `npm run site:build` passed. Browser smoke covered 6 existing public pages at mobile and desktop widths with zero automated WCAG A/AA findings.
- These baseline results predate the P0 page edits. Post-edit results are recorded in the current development status entry.

## P0 public page acceptance

- Every page has a skip link, one main heading, shared navigation and a clear Testnet or experimental boundary.
- Pages use repository evidence or official Stellar docs; none imply partnership, general model certification, production readiness or current authority from historical evidence.
- The Network page’s current policy action only performs RPC reads against a hardcoded issuer and code-hash pin. The expected subject is user supplied. It does not submit a transaction or derive trust pins from the receipt.
- The responsive rendered review must cover public pages and existing workspace routes. Static unit tests do not replace browser review.
