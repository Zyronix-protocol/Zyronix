"""Tests for Nexus SQLite backup, restore, and durable auth_epoch invalidation (#85)."""
import base64
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from stellar_sdk import Keypair

from services.nexus import auth
from services.nexus.api import Nexus
from services.nexus.ops import backup_database, restore_database
from services.nexus.store import current_auth_epoch


class _BytesReader:
    def __init__(self, data: bytes):
        self._data = data
        self._pos = 0

    def read(self, n=-1):
        chunk = self._data[self._pos:] if n < 0 else self._data[self._pos:self._pos + n]
        self._pos += len(chunk)
        return chunk


def _call(app, method, path, *, body=None, cookie=None, csrf=None):
    raw = b"" if body is None else json.dumps(body).encode("utf-8")
    env = {
        "REQUEST_METHOD": method,
        "PATH_INFO": path,
        "QUERY_STRING": "",
        "HTTP_HOST": app.host,
        "CONTENT_LENGTH": str(len(raw)) if method != "GET" else "",
        "wsgi.input": _BytesReader(raw),
        "REMOTE_ADDR": "127.0.0.1",
    }
    if method != "GET":
        env["HTTP_ORIGIN"] = app.origin
        env["CONTENT_TYPE"] = "application/json"
    if cookie:
        env["HTTP_COOKIE"] = cookie
    if csrf:
        env["HTTP_X_NEXUS_CSRF"] = csrf
    captured = {}

    def start_response(status_line, headers):
        captured["status"] = int(status_line.split(" ", 1)[0])
        captured["headers"] = headers

    payload = json.loads(b"".join(app(env, start_response)).decode("utf-8"))
    return captured["status"], payload, captured["headers"]


def _cookie(headers, name):
    for k, v in headers:
        if k == "Set-Cookie" and v.startswith(name + "="):
            return v.split(";", 1)[0]
    raise AssertionError(f"cookie {name} not found")


class NexusRestoreInvalidationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.origin = "http://127.0.0.1:8090"
        self.now = 1_700_000_000
        self.live_db = self.base / "live.db"
        self.app = Nexus(self.live_db, self.origin, clock=lambda: self.now)

    def tearDown(self):
        self.tmp.cleanup()

    def _login(self, app, kp):
        st, ch, hdrs = _call(app, "POST", "/v1/auth/challenge", body={"account": kp.public_key})
        self.assertEqual(st, 201)
        ch_cookie = _cookie(hdrs, app.challenge_cookie)
        sig = base64.b64encode(kp.sign_message(ch["message"])).decode("ascii")
        st, sess, hdrs = _call(
            app, "POST", "/v1/auth/exchange",
            body={"challenge_id": ch["challenge_id"], "signature": sig},
            cookie=ch_cookie,
        )
        self.assertEqual(st, 200)
        return _cookie(hdrs, app.session_cookie), sess["csrf_token"]

    def test_restore_invalidates_old_sessions_and_challenges_even_without_row_deletion(self):
        kp = Keypair.random()
        sess_cookie, csrf = self._login(self.app, kp)
        st, org, _ = _call(
            self.app, "POST", "/v1/organizations",
            body={"name": "Durable Org"},
            cookie=sess_cookie, csrf=csrf,
        )
        self.assertEqual(st, 201)

        path = "/v1/organizations/" + org["id"]

        def create(collection, **fields):
            status, record, _ = _call(self.app, "POST", path + "/" + collection, body=fields,
                                      cookie=sess_cookie, csrf=csrf)
            self.assertEqual(status, 201, record)
            return record

        project = create("projects", name="Recovery")
        metadata = dict(project_id=project["id"], description="", commitment_hex=None,
                        onchain_contract=None, onchain_profile_id=None)
        model = create("models", name="Baseline", model_format='bounded-binary-classifier-u8-v1', **metadata)
        benchmark = create("benchmarks", name="Holdout", relation='ReferenceExact', row_count=4, **metadata)
        draft = create("evaluations", project_id=project["id"], model_id=model["id"], model_version=1,
                       benchmark_id=benchmark["id"], benchmark_version=1)

        ch_kp = Keypair.random()
        st, ch, hdrs = _call(self.app, "POST", "/v1/auth/challenge", body={"account": ch_kp.public_key})
        self.assertEqual(st, 201)
        ch_cookie = _cookie(hdrs, self.app.challenge_cookie)
        ch_sig = base64.b64encode(ch_kp.sign_message(ch["message"])).decode("ascii")

        backup_path = self.base / "backup.db"
        restore_path = self.base / "restored.db"
        backup_database(self.live_db, backup_path)

        # Even with purge_rows=False, bumping auth_epoch alone MUST reject old sessions and challenges!
        report = restore_database(
            backup_path, restore_path, origin=self.origin, now=self.now, purge_rows=False
        )
        self.assertEqual(report["previous_auth_epoch"], 1)
        self.assertEqual(report["new_auth_epoch"], 2)
        self.assertEqual(report["preserved_organizations"], 1)

        restored_app = Nexus(restore_path, self.origin, clock=lambda: self.now)
        self.assertEqual(_call(restored_app, "GET", "/v1/session", cookie=sess_cookie)[0], 401)
        self.assertEqual(
            _call(
                restored_app, "POST", "/v1/auth/exchange",
                body={"challenge_id": ch["challenge_id"], "signature": ch_sig},
                cookie=ch_cookie,
            )[0],
            401,
        )

        # Restart and verify invalidation survives restart and fresh login succeeds.
        restarted_app = Nexus(restore_path, self.origin, clock=lambda: self.now)
        self.assertEqual(_call(restarted_app, "GET", "/v1/session", cookie=sess_cookie)[0], 401)
        new_cookie, _ = self._login(restarted_app, kp)
        st_org, fetched, _ = _call(restarted_app, "GET", f"/v1/organizations/{org['id']}", cookie=new_cookie)
        self.assertEqual(st_org, 200)
        self.assertEqual(fetched["name"], "Durable Org")

        status, history, _ = _call(restarted_app, "GET", path + "/evaluations", cookie=new_cookie)
        self.assertEqual(status, 200)
        self.assertEqual(history["items"], [draft])

        with closing(sqlite3.connect(restore_path)) as db:
            self.assertEqual(current_auth_epoch(db), 2)

    def test_restore_refuses_to_overwrite_existing_database(self):
        backup_path = self.base / "backup.db"
        backup_database(self.live_db, backup_path)
        with self.assertRaises(FileExistsError):
            restore_database(backup_path, self.live_db, origin=self.origin, now=self.now)


if __name__ == "__main__":
    unittest.main()
