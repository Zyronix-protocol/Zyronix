# Nexus application API v1

## Sign in with Freighter

Build the browser module with `npm ci && npm run nexus:build` before starting
Nexus. Open `/studio/agents` using the configured origin. Choose **Connect
Freighter on Testnet**, review the exact challenge, and choose **Sign in with
Freighter**. The message names the origin, account, Testnet network ID,
single-use nonce and expiry. Only approve the expected sign-in message.
A separate approval is needed to submit a transaction. Manual SEP-53
signature entry remains available. Never paste a private key.

## Check an existing certificate from an evaluation

Open **Proof and certificate references**, load the saved references and
choose **Check certificate and policy on Testnet**. Supply the original
public vector and independently obtained issuer, WASM hash, expected
subject and policy ID. The signed-in public account is the simulation source.
No wallet approval or transaction submission is needed. The public vector
is checked locally against the saved digests before querying Testnet.

The result distinguishes the current policy simulation from historical
transaction availability. Missing history leaves issuance unconfirmed.
If ledger entries need restoration, ask the issuer operator to restore
them before retrying. An incomplete check grants no authorization.
The observations are temporary and never overwrite the saved record.

## Certify a saved Atlas16 evaluation on Testnet

Install the Rust target with `rustup target add wasm32-unknown-unknown`.
Run `npm ci` and `npm run nexus:workspace` at the repository root before
starting the local workspace. This builds the wallet bundle and the Atlas16
worker's WebAssembly module. The JS-only `nexus:build` command still supports
installations that import externally generated public vectors. Rebuild after updating the client. The bundle
is served by Nexus at the same origin as the workspace. A static site alone
cannot write to an organization.

1. Sign in at `/studio/agents` as an owner or editor. Select the same
   funded Testnet G account in Freighter. Use only non-sensitive test inputs
   and independently trusted issuer, WASM and admitted profile identifiers.
2. Open **Generate an Atlas16 proof** on a sixteen-row AtlasThreshold
   evaluation with both commitments. Supply independently trusted issuer,
   WASM and profile identifiers. **Connect and derive context** checks the
   admitted commitments and generates a fresh nonce. Starting over creates
   a different context.
3. Select the original private Atlas16 witness JSON (up to 128 KiB), the
   compressed proving key for the admitted profile (up to 64 MiB), and the
   minimum correct count from 1 to 16. **Generate local proof** uses a
   single-use worker with network access disabled. The browser verifies
   the proof with the supplied key and checks the saved commitments. Cancel
   or edit an input to discard the current job. Jobs time out after five
   minutes. Download the public vector and context with its nonce before
   leaving. Treat both as linkable public artifacts.
4. **Save public proof and continue** rechecks the verification key against
   the admission and sends the public vector to Nexus. The certification
   panel reuses the vector and nonce. To resume after a reload, load the
   saved references, open **Certify with Freighter** and supply the original
   public vector and pins including the nonce. The browser compares the digests and commitments, checks the
   admitted verification key and context, then simulates certification.
5. Check the public threshold, account, issuer, profile, expected certificate,
   expiry and maximum fee. The client refuses fees above 1 Testnet XLM.
   Before approving, use **Download recovery file** to retain the public
   vector, evaluation and proof identifiers, subject, issuer, profile, nonce
   and transaction hash. Each simulation can produce a new hash. Keep the file
   for the exact review you sign. This file can expose links between your
   workspace and wallet. Store it privately. It contains no witness, proving
   key, signed envelope or session token. A download does not prove submission.
   **Approve in Freighter and submit** requires an explicit signature.
   After approval the browser checks the signed envelope, sends it once
   and polls Testnet. The invocation and public proof become public.
6. Keep the transaction hash. If polling or saving fails, reopen the same
   proof, re-enter the pins and vector, supply the hash and choose **Check
   confirmation and save**. This only reads the chain and links the result.
   The tab retains the pending hash in session storage when available.
   Alternatively, reopen the proof as the same account, enter the independently
   trusted issuer, WASM hash and profile, select your recovery file and choose
   **Check confirmation and save**. Imported files cannot set the trust pins.
   The file replaces the nonce and vector inputs. A different pending hash
   blocks import. Check the original transaction before clearing that hash or
   preparing a replacement. After RPC history expires, confirmation may be
   unavailable. Verify current authorization separately.

To exercise browser proving locally, install the Nexus browser test
dependencies and `experiments/bls12-381/requirements.txt`, then run
`cargo build --release --locked --manifest-path experiments/bls12-381/Cargo.toml -p zyronix-bls-prover`
and `python -m services.nexus.atlas_smoke` after the workspace build.
The test supplies isolated wallet and context reads, generates a fresh
key and witness, checks cancellation and malformed keys, independently
verifies the browser proof and checks exactly what Nexus receives.

Only a matching successful invocation, issuance ledger and certificate can
complete this wallet flow. Linked metadata alone is not authority. Independently
check current revocation and policy in Core V2. The existing manual receipt
path remains available and has separate trust requirements.

Nexus is the local Zyronix service for signed application login, organizations,
memberships, projects, versioned agent metadata, and tenant-scoped versioned
model and benchmark metadata. It keeps its own SQLite database. Model format
support is limited to the bounded two-feature unsigned-byte binary classifier;
benchmarks support `ReferenceExact` (four rows) and `AtlasThreshold` (sixteen
rows). The service stores commitments and optional on-chain profile references
as supplied metadata, not as admission or verification evidence. Private model
files, benchmark rows, salts and witnesses are not accepted. Nexus stores version-pinned drafts. Proof Studio performs local four-row proof checks with an optional draft comparison file. Atlas16 drafts with both commitments can export the same comparison format for the Core V2 local public-vector inspection panel. The panel checks encoding and both commitments against the explicitly expected BLS12-381 threshold relation, without verifying pairing validity or claiming certification. The project overview counts active model and benchmark records and version-pinned drafts using the authenticated, paginated Nexus responses; it does not count on-chain certificates. The history indexer
continues to serve chain observations independently. Application membership,
a session or a project identifier confers no permission on Stellar.

## Local start

From the repository root, with Python 3.10+ and a writable private directory on
a local filesystem:

```sh
python -m venv .venv
.venv/bin/python -m pip install -r services/nexus/requirements.txt
mkdir -p -m 700 private/nexus
.venv/bin/python -m services.nexus.api --database private/nexus/nexus.db
curl --fail http://127.0.0.1:8090/readyz
curl --fail http://127.0.0.1:8090/v1/openapi.json
.venv/bin/python -m unittest discover -s services/nexus -v
```

The launcher listens on IPv4 loopback. It creates the initial schema on first
start and checks the stored origin, network and schema version on subsequent
starts. `--port` changes the listener port, and `--origin` sets the exact
browser origin including a non-default port. Keep the browser and API on a
dedicated origin. For a private HTTPS integration, route API requests through
the same HTTPS origin, preserve its exact `Host` header, and configure that
origin explicitly. The listener itself serves HTTP on loopback. Cookies are
scoped by host across ports. Keep unrelated apps on another hostname and keep
the development database separate from any shared environment.

## Authentication and Stellar standards

Nexus v1 authenticates possession of the private Ed25519 key for a canonical
Stellar `G` StrKey. The Testnet deployment scope is the SHA-256 digest of
Stellar's Testnet passphrase. It is a signed application context. Verification
works offline for unfunded keys and does not resolve account existence, signer
weights, thresholds or contract account authorization.

- [SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
  defines web authentication for classic accounts, including transaction
  challenges, server signatures and validation against signer thresholds when
  applicable. Use that separate method if the product requires current ledger
  authorization. Nexus v1 implements neither the transaction nor its token format.
- [SEP-45](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md)
  defines web authentication for contract accounts using Soroban authorization
  entries and simulation. Nexus v1 rejects contract and muxed identifiers.
- [SEP-53](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0053.md)
  defines the message signing format. Nexus verifies that format with the
  existing Stellar Python SDK pin. HTTPS authenticates the service origin in
  HTTPS mode. The Nexus challenge, cookie and session protocol is application specific.

1. Send `{"account":"G…"}` to `POST /v1/auth/challenge`. The service issues a
   120 second nonce, a browser binding cookie and the exact text to sign.
   Check the returned public key, origin and expected Testnet network ID.
   Display the actual text to the signer. Sign it through a wallet that
   supports Stellar message signing.
2. Send `{"challenge_id":"…","signature":"…"}` to `POST /v1/auth/exchange`
   from the same browser. Encode the 64 signature bytes as standard padded
   base64. Send the challenge cookie automatically. The server reconstructs
   the exact UTF-8 text from trusted deployment settings and database values.
   It consumes the nonce and creates the session in a single transaction.
   Wallet seed phrases and signing keys stay with the signer.
3. Read `GET /v1/session` for the current account, expiry and CSRF token.
   Supply `X-Nexus-CSRF` with authenticated mutations. Each mutation also
   requires its own JSON body and the configured origin. Use `{}` for rotate,
   logout and membership deletion. The local API does not authorize cross-origin
   calls with CORS. Serve browser clients from the same origin.
4. Use `POST /v1/session/rotate` to replace both the cookie and CSRF token.
   The existing cookie becomes invalid at commit. Sessions expire after 15
   minutes without rotation and have an eight hour absolute lifetime. Use
   `POST /v1/session/logout` to delete the active session immediately. An
   application login proves key possession at exchange time only.

`POST /v1/session/logout-all` revokes every current application session for
the signed-in G account. It requires the current session, the configured origin
and a CSRF token. It also cancels outstanding sign-in challenges for that account,
clears both browser cookies and leaves other accounts' sessions and challenges
intact. A fresh sign-in challenge is required to log in again. Use an empty JSON object as its body.

Session and challenge binding cookies use `HttpOnly`, `SameSite=Strict` and
`Path=/`. HTTPS origins also set `Secure` and use the `__Host-` prefix. The
explicit loopback HTTP mode uses unprefixed cookies without `Secure`. The
database persists token digests. A challenge request replaces the calling
browser's previous pending challenge. Keep one sign-in flow active per browser.

## Organizations, memberships and projects

| Operation | Access |
| --- | --- |
| Create organization | Any signed-in application identity becomes its owner |
| List/view organizations | Current membership for each returned organization |
| View members and organization audit | Owner |
| Set membership to `editor` or `viewer`, or revoke it | Owner |
| List/read projects | Owner, editor or viewer |
| Create project | Owner or editor |

Organization ownership is fixed in this version. An owner grants membership
directly to a public key, so verify the address separately before assigning a
role. An editor or viewer can belong to multiple independent organizations.
Revocation takes effect on the next request even with an otherwise valid
session. Project lookups require both a tenant ID and project ID. Missing and
out-of-scope records share an unavailable response. Lists return up to 50
records with a keyset cursor. The owner-only organization audit records
successful resource and membership changes in the same transaction as the
operation. Authentication events are retained separately from tenant queries.

Error bodies contain `error.code` and `error.message`. OpenAPI documents JSON
inputs, cookie authentication, CSRF and scoped resources. Liveness only checks
HTTP process response. Readiness checks the stored deployment context and
required tables. Requests have a 4 KiB body limit. The local database also
bounds active challenges and sessions, and the loopback server applies a
socket timeout.

## Agent metadata registry

Agents live under `/v1/organizations/{org}/agents`. Current members can read
the current record and its version history. Owners and editors can create
agents with `name`, a short `description` and a canonical
`declared_runtime_account` public key. The creating identity owns the agent
record. Use public metadata in these fields.

| Operation suffix on `/{agent_id}` | Method | Body fields |
| --- | --- | --- |
| none | GET | none |
| `/versions` | GET | none |
| none | PUT | `expected_version`, `name`, `description` |
| `/rotate` | POST | `expected_version`, `declared_runtime_account` |
| `/transfer` | POST | `expected_version`, `owner_account` |
| `/revoke` | POST | `expected_version` |

The record owner can mutate an agent while they remain an editor or
organization owner. The organization owner can administer all of its agent
records and recover ownership after a member loses access. A transfer assigns
administrative ownership to an existing editor or organization owner. This is
an internal role assignment by an authorized administrator. It takes effect
immediately, and the audit history records who performed it.

Every successful mutation appends a version and advances the current pointer
atomically. Mutations require the version the caller observed. A stale version
returns a conflict and leaves the history unchanged. Revocation is terminal.
Current records remain visible with their revoked state. Older versions
preserve the declared key, owner, metadata and change actor as of that version.

The runtime key is a declaration made by the owner. It grants no Nexus role,
Stellar authority, passport, delegation, proof of capability or evidence of
runtime inference. Asset identifiers, contracts, proofs and credential
secrets do not belong in the registry. SQLite migration `002.sql` adds the
registry and preserves existing tenant and authentication data.

## Architecture and operating scope

The indexer already uses Python and SQLite. This slice uses the same runtime,
the pinned Stellar SDK and Python's WSGI interface. FastAPI could automate
OpenAPI generation and validation as the route count grows. That would add
framework and server dependencies while the current route table, strict input
validation and OpenAPI schema fit the local API. Revisit the framework when a
deployable service, middleware ecosystem or generated types justify it.

SQLite WAL mode allows readers with a writer. Each mutation acquires a write
transaction before reading session and membership state. The same transaction
covers authorization and any state change, including nonce consumption and
rotation. The readiness route checks storage readability but does not promise
write availability when the disk is full or contended. Before selecting
PostgreSQL, measure mixed reads, writes, concurrent sessions, lock waits and
restart behavior. Preserve tenant composite keys, current-membership checks
and transactional mutation semantics in the migration.

For backups, use the SQLite online backup API via `python -m services.nexus.ops backup`
(or the SQLite CLI `.backup` command) to obtain a consistent snapshot with WAL active.
Never copy a live WAL-mode SQLite file directly while writers are active. Keep backups
private (`0600` permissions, outside version control).

```sh
python -m services.nexus.ops backup --source private/nexus/nexus.db --dest private/backups/nexus.backup.db
python -m services.nexus.ops restore --backup private/backups/nexus.backup.db --dest private/restored/nexus.db --origin http://127.0.0.1:8090
```

### Restore and durable session/challenge invalidation

SQLite migration `003.sql` adds a durable `auth_epoch` column to `deployment`,
`sessions`, and `challenges`. Every session and challenge is bound to the
`deployment.auth_epoch` active when it was issued, and `require_session` /
`verify_challenge` reject any row whose `auth_epoch` does not match
`deployment.auth_epoch`.

`services.nexus.ops restore` enforces the following recovery boundary:

1. **Isolated destination:** Refuses to overwrite an existing database path; always restores to a new path.
2. **Integrity verification:** Runs `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, schema version validation, and deployment `(origin, network_id)` checks.
3. **Durable credential invalidation:** Increments `deployment.auth_epoch` in the restored database and purges pre-restore rows from `sessions` and `challenges`. Even if pre-restore rows were preserved or reinserted, they remain permanently rejected because their `auth_epoch` is stale, and this invalidation survives process restarts.
4. **Tenant preservation:** Organizations, memberships, projects, agent metadata versions, and audit history are preserved intact, and a `nexus.database_restored` audit entry is appended.
5. **Post-restore verification:** Start Nexus against the restored path, confirm `/readyz` returns 200, confirm pre-restore session/challenge cookies receive HTTP 401, and verify a fresh SEP-53 sign-in can access restored organizations before switching traffic.

Because backups taken during active writes capture a consistent SQLite snapshot
boundary, writes committed before the snapshot are present, writes committed
after the snapshot are absent, and in-flight transactions are rolled back by
SQLite recovery. Retain the previous database for rollback and reconcile any
post-backup membership or organization changes separately.

Automated verification of this flow (concurrent writes during backup, restore to
new paths, SQLite integrity checks, session/challenge invalidation across
restarts, and indexer resume) is implemented in `ops/drills/backup_restore_drill.py`
and `services/nexus/test_restore_invalidation.py` (run by `.github/workflows/ops-monitoring-restore.yml`).

The runnable service is for private development. Public deployment requires
a reviewed HTTPS proxy configuration, concurrency and rate limits, bounded
retention for organization data and audits, restore drills and security
review. Challenge issuance and signature exchange each have a separate rolling
60-second window. Each permits 30 attempts per direct peer and 300 per process.
Rejected requests receive HTTP 429 and Retry-After when throttled. The window
uses a monotonic clock, ignores forwarded headers and resets at restart.
Clients behind one proxy share its allowance. Use a trusted ingress for
distributed enforcement. The server keeps peer addresses in memory only
for throttling and evicts expired entries on the next attempt for that operation. The CLI suppresses raw request logs. Storage error logs
carry a fixed event code without tokens, signatures or request bodies. The
service does not receive private proving witnesses or exercise Stellar
authorization. Keep transactions and contract policy checks in the existing
pinned SDK flow.

## Agent Studio

With the local service running at its default origin, open
[Application workspace](http://127.0.0.1:8090/studio/agents). Use a test G address.
Review the origin, network, account, nonce and expiry. Sign the exact challenge
with an external Stellar SEP-53 message signer and enter its Base64 signature.
Never paste a seed. Plain Ed25519 signing of the raw text will fail.

Create or select an organization. Owners and editors can register a named agent
with a declared public runtime account. Use **Manage record** to edit metadata, rotate the declared
runtime public key, or transfer record ownership to a current editor or
organization owner. Check the agent ID and destination account before confirming
a rotation or transfer. Inspect immutable history, or confirm revocation of the
current version when authorized. Refresh after a version
conflict. Revocation changes application metadata only. It cannot invalidate
an on-chain passport. The page uses a same-origin session and clears the
display on logout or expiry. It loads all pages for a small local tenant.

For an optional regression run, use an isolated test environment with the
service requirements, Python Playwright and its Chromium browser installed.
Run `python -m services.nexus.studio_smoke` at the repository root. The test
creates temporary SQLite data and ephemeral keys and submits no transactions.
It checks keyboard sign-in, focus after dynamic updates and failures, stale
version recovery, organization isolation, and mobile and desktop layout. To
use a system Chromium build instead of Playwright's downloaded browser, set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its absolute executable path.
Set `STUDIO_SCREENSHOT_DIR` to an output directory to save screenshots of
the temporary registry at both viewport widths. These contain generated
public keys but no signing secrets.

## Organization access in the workspace

Sign in at `/studio/agents`, select the organization and open **Members and audit**.
Owners can grant viewer or editor access to a Stellar public account, change the
role by saving the same public key again, or revoke membership. Check the full
organization ID and account in the confirmation. These operations affect Nexus
membership only. Ledger permissions require separate Stellar authorization.

Open **Organization activity** to read the audit trail in cursor order. Load
additional pages with **Load more activity**. Changing organizations closes
the activity history and clears the previous membership list. Only owners can
read these views. Nexus checks active membership on each API request.

## Project evaluation drafts

Migration 005 adds one draft per organization, project and pair of model and
benchmark versions. After backing up the database, start Nexus to apply the
migration and check `/readyz`. Restoring a pre-migration snapshot requires
the corresponding older service revision.

Create an active model and benchmark in one project. In **Evaluation drafts**,
choose both versions and save. The owner and editors can create drafts. Viewers
can read the records. The API accepts only `project_id`, `model_id`,
`model_version`, `benchmark_id` and `benchmark_version` at
`POST /v1/organizations/{org}/evaluations`. List with GET and the existing
`after` cursor. A 409 indicates a duplicate pair, an archived input or a
version conflict. Refresh the project and inspect the versions before retrying.

Drafts display the original public commitments and relation from the selected
versions. Missing commitments are displayed as unspecified. Proof generation,
verification and policy authorization each require separate evidence. No
client-supplied status, witness or proof is accepted by the draft endpoint.

### Compare a draft with the browser prover

1. Record the two public commitments as 64 lowercase hex characters on the
   selected model and four-row benchmark versions. Keep synthetic private inputs
   on the prover device. Save the draft and choose **Download comparison file**.
2. In the public workspace open **Proof Studio** and choose **Generate** or
   **Import proof**. Attach the JSON file, then use the usual proof inputs. The
   selection applies to one attempt. Reattach it after changing modes or retrying.
3. Inspect both displayed commitments against your independently chosen values.
   A different commitment suppresses the result and transaction controls. Check
   the source versions and rerun with the correct files.

The 2 KiB comparison format contains only the format marker, draft ID,
relation and two commitments. Anyone can construct this file. It supplies
comparison values and grants no authority. The verifier still requires its
own key, expected policy, subject and live Testnet state. The browser reads the
file locally and sends no result to Nexus. The sixteen-row relation uses a
separate native workflow.

### Record evaluation evidence (migration 006)

Back up the database before upgrading. The evaluation workspace now tracks
three application states: `draft`, `proof_recorded`, and
`certificate_referenced`. These indicate the presence of saved metadata, not
mathematical validity, current network state or policy authorization.

- Open **Proof and certificate references** on a version-pinned evaluation.
  Explicitly select a supported public vector (BN254 four-row or BLS Atlas16).
  The service strictly decodes the public encoding and compares both
  commitments with the selected versions. It retains only the SHA-256 digests,
  relation, context, evidence, metric, actor and time, never the proof file,
  verification key or private witness. Preserve the public vector separately.
- For Atlas16, load the saved reference and record the canonical Testnet issuer,
  profile, certificate, subject, nonce and transaction hash from your own
  certification output. Alternatively, choose the public Testnet runner receipt
  in **Fill from a public Atlas16 Testnet receipt**. The browser checks internal
  consistency, relation, metric and evidence before filling the six fields.
  Replacing a receipt clears previous values. Review the identifiers and select
  **Save certificate reference**. Only these text fields are submitted. The
  receipt stays local. These identifiers are user assertions. Nexus does not
  submit transactions or check the chain. The reference is immutable.
- Export the certificate reference for independent examination. Use the original
  public vector and separately trusted issuer/WASM, subject and policy pins.
  Check actual native pairing, key admission, certificate contents, revocation
  and current policy on Stellar. A saved reference never authorizes a consumer.

Endpoints under `/v1/organizations/{org}/evaluations/{id}`:
`GET` reads the evaluation; `GET /proofs?after=...` lists references;
`POST /proofs` accepts only `{"vector": ...}`; and
`POST /proofs/{proof_id}/certificate` accepts the six certificate identifiers.
Current owners and editors may write; current viewers may read. Duplicates
return 409, and cross-organization access is unavailable. Digests use
SHA-256 over sorted compact ASCII JSON. An existing resource version's profile
pin, if present, must agree with the certificate reference. The SQLite
migration preserves historic drafts and adds tenant-scoped foreign keys.

To check an export in the public workspace, open **Core V2 → Verify a saved
evaluation certificate**. Supply the two files and independently sourced
issuer, executable SHA-256, subject and policy ID, plus a public Testnet
simulation account. The application compares both SHA-256 digests, the public
statement, the live admitted profile and key, the contract-derived context,
native pairing, the current certificate and the selected policy. A revoked,
disabled, mismatched or unavailable state never establishes authorization.
The check sends only public data to the Testnet RPC and submits no transaction.
A successful simulation is an observation, not an atomic snapshot or proof
of future authorization. For direct single-operation certifications with available
history, the checker recomputes the Testnet transaction hash, compares the
exact Soroban invocation (including the proof), and checks both the returned
certificate ID and issuance ledger. Mismatches stop the check. An unavailable
historical record is labelled separately from the current policy simulation.

### Reproduce the Nexus to Core V2 browser check

At the repository root, build the SDK and site with `npm run build` and
`npm run site:build`. Start a loopback server with
`python3 -m http.server 3014 --bind 127.0.0.1 --directory dist/site`.
With Python and Node Playwright Chromium installed, run in another shell:

```sh
export ZYRONIX_REFERENCE_DIR="$(mktemp -d)"
python -m services.nexus.studio_smoke &&
  ZYRONIX_LIVE_REFERENCE=1 node apps/website/evaluation-evidence-smoke.mjs
```

This exercises two actual downloads from a temporary Nexus tenant, then
checks them at 390 and 1280 pixels. It uses the published, deliberately
revoked V10 fixture. Expect a matching transaction, accepted proof and denied
policy. The live exercise requires retained Testnet state and transaction
history. The default browser suite exercises local mismatch rejection offline.
