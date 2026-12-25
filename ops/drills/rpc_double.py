"""Deterministic local Stellar Soroban JSON-RPC double for operational drills (#85).

Supports normal RPC operation, unavailability, recovery, artificial latency,
repeated transaction lookup failures, retention gaps, and Testnet reset simulation.
"""
import base64
import hashlib
import json
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TESTNET_PASSPHRASE = "Test SDF Network ; September 2015"


def make_scval_symbol(name: str) -> str:
    raw = name.encode("ascii")
    return base64.b64encode(struct.pack(">II", 15, len(raw)) + raw + b"\0" * (-len(raw) % 4)).decode()


def make_scval_bytes32(hex_str: str) -> str:
    raw = bytes.fromhex(hex_str)
    if len(raw) != 32:
        raise ValueError("expected 32 bytes")
    return base64.b64encode(struct.pack(">II", 13, 32) + raw).decode()


def make_event_id(ledger: int, seq: int = 1) -> str:
    return f"{(ledger << 32) | seq:019d}-0000000000"


def make_synthetic_event(contract: str, ledger: int, index: int, *, include_success_flag: bool = True) -> dict:
    cert_hex = hashlib.sha256(f"synthetic-cert-{ledger}-{index}".encode()).hexdigest()
    tx_hash = hashlib.sha256(f"synthetic-tx-{ledger}-{index}".encode()).hexdigest()
    event = {
        "type": "contract",
        "ledger": ledger,
        "id": make_event_id(ledger, index),
        "contractId": contract,
        "topic": [
            make_scval_symbol("certified"),
            make_scval_bytes32(cert_hex),
            make_scval_bytes32("00" * 32),
        ],
        "value": "AAAAAQ==",
        "txHash": tx_hash,
    }
    if include_success_flag:
        event["inSuccessfulContractCall"] = True
    return event


class DeterministicRPCDouble:
    """Thread-safe local HTTP JSON-RPC server simulating Soroban RPC."""

    def __init__(self, contract: str, *, network: str = TESTNET_PASSPHRASE, oldest_ledger: int = 100, latest_ledger: int = 120):
        self.lock = threading.Lock()
        self.contract = contract
        self.network = network
        self.oldest_ledger = oldest_ledger
        self.latest_ledger = latest_ledger
        self.unavailable = False
        self.delay_seconds = 0.0
        self.fail_tx_lookups = False
        self.hash_salt = "epoch-1"
        self.events: list[dict] = []
        self._server = None
        self._thread = None

    def add_event(self, ledger: int, index: int = 1, *, include_success_flag: bool = True) -> dict:
        with self.lock:
            ev = make_synthetic_event(self.contract, ledger, index, include_success_flag=include_success_flag)
            self.events.append(ev)
            self.events.sort(key=lambda e: e["id"])
            if ledger > self.latest_ledger:
                self.latest_ledger = ledger
            return ev

    def advance_tip(self, new_latest: int):
        with self.lock:
            self.latest_ledger = new_latest

    def set_unavailable(self, flag: bool):
        with self.lock:
            self.unavailable = flag

    def set_delay(self, seconds: float):
        with self.lock:
            self.delay_seconds = max(0.0, float(seconds))

    def set_fail_tx_lookups(self, flag: bool):
        with self.lock:
            self.fail_tx_lookups = flag

    def inject_retention_gap(self, new_oldest: int):
        with self.lock:
            self.oldest_ledger = new_oldest
            if self.latest_ledger < new_oldest:
                self.latest_ledger = new_oldest

    def simulate_testnet_reset(self, *, new_latest: int = 10, new_salt: str = "epoch-reset"):
        with self.lock:
            self.oldest_ledger = 1
            self.latest_ledger = new_latest
            self.hash_salt = new_salt
            self.events = []

    def _ledger_hash(self, seq: int) -> str:
        return hashlib.sha256(f"{self.hash_salt}:ledger:{seq}".encode()).hexdigest()

    def handle_rpc(self, method: str, params: dict) -> dict:
        with self.lock:
            delay = self.delay_seconds
            unavailable = self.unavailable
        if delay > 0:
            time.sleep(delay)
        if unavailable:
            raise ConnectionError("RPC double is stopped/unavailable")

        with self.lock:
            if method == "getNetwork":
                return {"passphrase": self.network}
            if method == "getHealth":
                return {
                    "status": "healthy",
                    "oldestLedger": self.oldest_ledger,
                    "latestLedger": self.latest_ledger,
                }
            if method == "getLedgers":
                seq = params["startLedger"]
                if seq < self.oldest_ledger or seq > self.latest_ledger:
                    return {"ledgers": []}
                return {"ledgers": [{"sequence": seq, "hash": self._ledger_hash(seq)}]}
            if method == "getEvents":
                pagination = params.get("pagination", {})
                limit = int(pagination.get("limit", 100))
                cursor = pagination.get("cursor")
                if cursor:
                    matched = [e for e in self.events if e["id"] > cursor]
                else:
                    start = params["startLedger"]
                    end = params.get("endLedger", self.latest_ledger + 1)
                    matched = [e for e in self.events if start <= e["ledger"] < end]
                page = matched[:limit]
                next_cursor = page[-1]["id"] if len(matched) > limit else None
                res = {
                    "oldestLedger": self.oldest_ledger,
                    "latestLedger": self.latest_ledger,
                    "events": page,
                }
                if next_cursor:
                    res["cursor"] = next_cursor
                return res
            if method == "getTransaction":
                tx_hash = params.get("hash", "")
                if self.fail_tx_lookups:
                    return {
                        "status": "NOT_FOUND",
                        "latestLedger": self.latest_ledger,
                        "txHash": tx_hash,
                    }
                for ev in self.events:
                    if ev["txHash"] == tx_hash:
                        return {
                            "status": "SUCCESS",
                            "ledger": ev["ledger"],
                            "latestLedger": self.latest_ledger,
                            "txHash": tx_hash,
                        }
                return {
                    "status": "NOT_FOUND",
                    "latestLedger": self.latest_ledger,
                    "txHash": tx_hash,
                }
            raise ValueError(f"unsupported RPC method: {method}")

    def start(self) -> str:
        double = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length))
                try:
                    result = double.handle_rpc(payload["method"], payload.get("params") or {})
                    body = json.dumps({"jsonrpc": "2.0", "id": payload.get("id", 1), "result": result}).encode()
                    self.send_response(200)
                except ConnectionError as exc:
                    body = json.dumps({"jsonrpc": "2.0", "id": payload.get("id", 1),
                                       "error": {"code": -32000, "message": str(exc)}}).encode()
                    self.send_response(503)
                except Exception as exc:
                    body = json.dumps({"jsonrpc": "2.0", "id": payload.get("id", 1),
                                       "error": {"code": -32603, "message": str(exc)}}).encode()
                    self.send_response(500)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, fmt, *args):
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return f"http://127.0.0.1:{self._server.server_port}"

    def stop(self):
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        if self._thread is not None:
            self._thread.join(timeout=2)
            self._thread = None
