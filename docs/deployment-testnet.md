# Experimental public Testnet deployment

This is the deployable architecture and release runbook for the current source. It
does not assert that the full Nexus application is publicly hosted. The existing
public site is a static browser workspace; the Nexus database and indexer are
separate services. Do not interpret historical receipts as current authorization.

## Current inventory and target topology

| Component | Current implementation | Placement for an external pilot |
| --- | --- | --- |
| Website and browser proof workspace | `apps/website`, `explorer`, Vercel `vercel.json`; no server-side data writes | Existing Vercel static project for public pages and browser-only Testnet Studio |
| Nexus application | `services/nexus`, WSGI, SQLite WAL, same-origin cookies and CSRF; current launcher binds loopback | One persistent Linux VM or container host with a durable encrypted block volume and HTTPS reverse proxy; one Nexus process initially |
| Nexus database | SQLite schema migrations 001–003 and transaction-scoped authorization | Local filesystem on that persistent volume, never a serverless function filesystem or network share; retain WAL files with the database during recovery |
| Indexer and read-only history | `services/indexer/multi.py` coordinates isolated SQLite databases; loopback-only API | Same persistent host initially, separate private directory and process; scheduled bounded sync; proxy only public read endpoints |
| Stellar RPC | Exact Testnet passphrase checked by readers and indexer | Official Testnet RPC or a separately operated compatible provider, with HTTPS and a measured retention window; unavailable RPC means no positive policy decision |
| Policy verification | Browser Studio, Connect and contract `satisfies`/consumer | Direct pinned Testnet RPC read from clients; history API remains non-authoritative |
| Monitoring | `/healthz`, `/readyz`, indexer `/v1/health`, `/v1/ops/health`, `ops/monitoring/alerts.yml` | HTTPS external probes, private operational probe, disk/volume/backup-age alerts and a privacy-safe error sink |
| Recovery | `services.nexus.ops`, indexer checkpoints, `ops/drills/backup_restore_drill.py` | Encrypted off-host SQLite snapshots, retained deployment receipt/config, periodic isolated restore drill and checkpoint comparison |

Use a **dedicated application origin** for the Nexus UI and API. On that host,
the proxy routes `/v1/*` and `/studio/*` to the loopback Nexus listener and
serves the built `dist/site` at `/`. Route index history through a distinct
read-only path or origin, after reviewing its `Host` restrictions. Never forward
Nexus cookies to the indexer. Keep the existing public Vercel site independent
until this origin has passed the release gates. A future database migration
requires an explicit data model, transactional migration, rollback and restore
plan; switching SQLite to a hosted SQL product is not a deployment shortcut.
This placement follows [Vercel's function filesystem limits](https://vercel.com/docs/functions/runtimes),
which make function-local SQLite data ephemeral, and [SQLite's WAL rule](https://www.sqlite.org/wal.html),
which requires all processes using one WAL database to share a host rather
than a network filesystem.

## Environment separation

`ops/deployment/{local,test,preview,testnet}.env.example` show the required
non-secret settings. Copy only into an operator-owned file outside the checkout.
`python -m ops.deployment.env check` validates the exact origin, stage, port,
absolute database path and HTTPS RPC URL. `python -m ops.deployment.env nexus`
validates them again and starts the loopback Nexus listener. Preview and public
Testnet require HTTPS and an existing mode-0700 database directory outside
`/tmp` and `/run`. This guards common mistakes; operators must separately
verify the mounted volume is durable. The database binds the origin and Testnet
network ID at migration time, so copying it to a different origin fails closed.

| Stage | Data and identities | Exposure |
| --- | --- | --- |
| Local | Disposable private SQLite and synthetic signers | Loopback HTTP only |
| Automated test | Per-test temporary SQLite and generated keys | Loopback HTTP only; no live Testnet writes |
| Preview | Separate persistent database, separate HTTPS origin and synthetic data | Access controlled; never share public Testnet session or database |
| Public Testnet demo | Dedicated persistent database, HTTPS origin and reviewed synthetic demonstration records | Public experimental access after the gates below |

Set sensitive values, including any reverse-proxy credentials, monitoring
tokens, signing identities and RPC provider API keys, in the host's protected
secret store. Do not put credentials in URLs or in `.env.example` files. Nexus
does not need a server signing seed for its current key-possession method. Keep
private witnesses in the browser/local prover; never send them to Nexus,
the indexer or an error tracker. Pin the expected verifier, release WASM,
network and policy in operator configuration rather than an untrusted artifact.

## Security and operations checklist

1. Build from an immutable reviewed commit. Record its SHA, site output hash,
   release manifest and deployment ID. Keep historical deployed executable IDs
   separate from the newly built WASM. Do not replace Testnet contracts merely
   because a new website was built.
2. Mount and verify the persistent volume, create Nexus and indexer directories
   mode 0700, run schema migration once, and perform a snapshot before each
   release. Restrict the local listeners to loopback. Terminate TLS at the proxy;
   preserve the exact public `Host` and `Origin` for Nexus. Apply ingress rate
   limits and a short request timeout. Nexus also limits sign-in in-process.
3. Expose only the read-only index routes required by the pilot. Index health,
   checkpoint and gap are operational signals, not policy verdicts. A gateway
   must call the pinned contract live and fail closed on RPC errors, archive,
   disabled profile, revocation or stale state.
4. Probe `/healthz` for process liveness and `/readyz` for Nexus schema and
   database readiness. Probe indexer `/v1/health` and authenticated private
   `/v1/ops/health` separately. Alert on lag, gap, restart loops, disk pressure,
   failed snapshots and missing successful restores. Log fixed event codes,
   status, duration and a random request ID; omit cookies, signatures, wallet
   addresses, query strings, private data and raw request bodies.
5. Schedule a consistent SQLite backup using `python -m services.nexus.ops
   backup` and back up each index database and its configuration. Encrypt and
   copy snapshots off-host. Test restoration to a **new** path using
   `python -m services.nexus.ops restore`, which checks integrity and advances
   `auth_epoch` to invalidate old sessions. Resume each index from its retained
   checkpoint; never erase a sticky gap or silently jump over unavailable RPC
   history. `ops/drills/backup_restore_drill.py` exercises this locally.
6. Roll back the static site to its recorded deployment ID. For Nexus, stop
   writes, restore the previous volume snapshot to an isolated path, run the
   restore validator and readiness checks, then switch traffic. A schema
   downgrade is not assumed to work. Reconcile writes after the backup point.
   Retain the previous image and database until the new release is verified.
7. For an incident, disable public ingress or the affected on-chain profile as
   appropriate, preserve logs and receipts, identify affected origin, contract
   and ledger range, rotate exposed operator secrets, restore from a tested
   snapshot, and publish a scoped Testnet status update. Report exploitable
   findings privately through `SECURITY.md`.
   Inspect any interrupted Testnet exercise receipt: a certification can be
   confirmed before a later gate step fails. The reference runner attempts an
   emergency revocation while its disposable signer is still in memory and
   records whether that transaction confirmed. A failed cleanup needs immediate
   operator investigation; never infer revocation from process exit.

## Release decision

The current Vercel site can provide a public experimental proof and read-only
verification workspace. A fully public Nexus application additionally needs
a provisioned persistent host, reviewed proxy and secret store, backup schedule,
operational probes and a real wallet sign-in acceptance run. Nexus currently
authenticates possession of a G-key only; current ledger signer authority,
multisignature and contract accounts are tracked in issue #84. It does not yet
store model records or evaluations, so the requested organization-to-certificate
journey cannot be represented as one deployed application workflow. This is a
release blocker, not a reason to label the browser workspace production-ready.
