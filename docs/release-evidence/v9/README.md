# V9 P0 browser evidence

Screenshots were captured from the locally built website in Chromium on 2026-12-29. `home-*` and `workspace-*` show the rendered app at desktop (1440px) and mobile (390px) viewports. `studio-proof-desktop.png` shows a fresh local WASM proof and its checked result. `network-live-testnet-desktop.png` shows a direct read from Stellar Testnet RPC, not fixture data: issuer WASM matched, the historical certificate was revoked and the policy denied the provided public synthetic subject at observed ledger 6,500,734. `network-mobile.png` shows the responsive evidence page before a live read.

These screenshots are UI evidence for this revision, not a hosted deployment, wallet acceptance, production review or Mainnet evidence. The browser smoke suite separately checks unavailable and mismatched evidence fail-closed states.
