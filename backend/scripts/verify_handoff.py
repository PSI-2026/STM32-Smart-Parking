"""Reproducible real-HTTP acceptance run, using temporary simulation databases.

No running server, shared database, credentials or physical adapter is used.
Run: python backend/scripts/verify_handoff.py [--report report.json]
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import fastapi
import uvicorn

from app.contracts.api import CommandResult, ParkingSnapshot
from app.settings import Settings

ROOT = Path(__file__).resolve().parents[2]


class Acceptance:
    def __init__(self):
        self.admin, self.operator, self.viewer = (secrets.token_urlsafe(32) for _ in range(3))
        self.base = ""
        self.results = []
        self.http = build_opener(ProxyHandler({}))
        self.posted_commands = []

    def record(self, name, **evidence):
        self.results.append({"scenario": name, "passed": True, **evidence})
        print(f"PASS {name}", flush=True)

    @contextmanager
    def server(self, database, *, auto_passage=True, worker_enabled=True):
        from app.main import create_app
        settings = Settings(database_path=database, mode="simulation", hardware_enabled=False,
            allow_anonymous_simulation=False, viewer_token=self.viewer, operator_token=self.operator,
            admin_token=self.admin, worker_enabled=worker_enabled, simulator_enabled=True,
            simulator_auto_passage=auto_passage, simulator_step_delay_ms=50,
            worker_interval_seconds=0.05, hourly_rate_bani=500)
        app = create_app(settings)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            address, port = listener.getsockname()
            server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False,
                                                   timeout_graceful_shutdown=5))
            thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
            self.base = f"http://{address}:{port}/api/v1"
            thread.start()
            try:
                deadline = time.monotonic() + 10
                while not server.started:
                    if not thread.is_alive() or time.monotonic() >= deadline:
                        raise RuntimeError("Temporary API did not start")
                    time.sleep(0.01)
                yield app
            finally:
                self.base = ""
                server.should_exit = True
                thread.join(timeout=10)
                if thread.is_alive():
                    raise RuntimeError("Temporary API did not stop")

    def request(self, path, *, body=None, role="operator", expected=200):
        headers = {"Accept": "application/json"}
        if role:
            headers["Authorization"] = "Bearer " + getattr(self, role)
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = Request(self.base + path, data=json.dumps(body).encode() if body is not None else None,
                          headers=headers)
        try:
            response = self.http.open(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            data = json.load(response)
            if response.status != expected:
                raise AssertionError(f"{path}: expected HTTP {expected}, got {response.status}: {data}")
        return data

    def snapshot(self):
        return ParkingSnapshot.model_validate(self.request("/snapshot"))

    def wait(self, read, predicate, *, timeout=10):
        deadline = time.monotonic() + timeout
        while True:
            value = read()
            if predicate(value):
                return value
            if time.monotonic() >= deadline:
                raise TimeoutError("Acceptance condition was not reached")
            time.sleep(0.05)

    def submit(self, identifier, action, *, replay=False, role="operator"):
        self.posted_commands.append(identifier)
        result = self.request("/commands", body={"commandId": identifier, "action": action},
                              role=role, expected=200 if replay else 202)
        result = CommandResult.model_validate(result)
        if result.command_id != identifier:
            raise AssertionError("Uncorrelated admission")
        return result

    def command(self, identifier):
        return CommandResult.model_validate(self.request("/commands/" + identifier))

    def execute(self, identifier, action, *, role="operator"):
        self.submit(identifier, action, role=role)
        return self.wait(lambda: self.command(identifier), lambda value: value.status not in ("accepted", "executing"))

    def closed(self, lane):
        self.wait(self.snapshot, lambda value: next(b for b in value.barriers if b.id == lane).state == "CLOSED")

    @staticmethod
    def done(result):
        if result.status != "done":
            raise AssertionError(f"Expected done, got {result.status}")
        return result

    def settle_exit(self, session, prefix):
        self.done(self.execute(prefix + "-pay", {"type": "pay", "sessionId": session}))
        self.closed("exit")
        self.done(self.execute(prefix + "-exit", {"type": "exit", "sessionId": session}))
        self.closed("exit")

    def run(self, directory):
        database = directory / "parking.sqlite3"
        with self.server(database):
            assert self.request("/health", role=None)["status"] == "healthy"
            denied = {"commandId": "access-denied", "action": {"type": "pay", "sessionId": "missing"}}
            assert self.request("/commands", body=denied, role=None, expected=401)["error"]["code"] == "UNAUTHORIZED"
            assert self.request("/commands", body=denied, role="viewer", expected=403)["error"]["code"] == "FORBIDDEN"
            self.request("/commands/access-denied", expected=404)
            self.record("authentication-before-admission", anonymous=401, viewer_write=403, command_absent=True)
            self.wait(self.snapshot, lambda value: value.capacity.available == 4)

            entry = self.done(self.execute("entry", {"type": "enter", "plate": "B 101 DEM"}))
            session = entry.session_id
            unpaid = self.execute("exit-unpaid", {"type": "exit", "sessionId": session})
            assert unpaid.status == "rejected" and unpaid.error.code == "PAYMENT_REQUIRED"
            payment = {"type": "pay", "sessionId": session}
            self.done(self.execute("pay", payment))
            amount = self.request("/sessions/" + session)["paidBani"]
            self.done(self.submit("pay", payment, replay=True))
            self.done(self.execute("pay-again", payment))
            assert self.request("/sessions/" + session)["paidBani"] == amount
            assert self.submit("exit-unpaid", {"type": "exit", "sessionId": session}, replay=True).status == "rejected"
            self.closed("exit")
            self.done(self.execute("exit", {"type": "exit", "sessionId": session}))
            assert self.request("/sessions/" + session)["status"] == "completed"
            self.wait(self.snapshot, lambda value: value.capacity.available == 4)
            self.record("entry-payment-exit-and-replay", unpaid_exit="rejected", payment_replay=200,
                        repeated_payment_bani=amount, final_capacity=4)

            self.done(self.execute("all-full", {"type": "set-all-slot-sensors", "occupied": True}, role="admin"))
            self.wait(self.snapshot, lambda value: value.capacity.available == 0)
            self.closed("entry")
            full = self.execute("entry-full", {"type": "enter", "plate": "B 999 DEM"})
            assert full.status == "rejected" and full.error.code == "PARKING_FULL"
            self.done(self.execute("all-free", {"type": "set-all-slot-sensors", "occupied": False}, role="admin"))
            self.record("full-parking", available=0, admission_result="PARKING_FULL")

            for node in ("S1", "G"):
                self.done(self.execute(f"{node}-offline", {"type": "set-node-online", "nodeId": node, "online": False}, role="admin"))
                snapshot = self.snapshot()
                assert snapshot.capacity.available is None
                assert all(slot.occupied is None for slot in snapshot.slots if node == "G" or slot.node_id == node)
                blocked = self.execute(f"{node}-blocked-entry", {"type": "enter", "plate": "B 505 DEM"})
                assert blocked.status == "rejected" and blocked.error.code == "DATA_UNAVAILABLE"
                self.done(self.execute(f"{node}-online", {"type": "set-node-online", "nodeId": node, "online": True}, role="admin"))
                self.wait(self.snapshot, lambda value: value.capacity.available == 4)
            self.record("unavailable-node-and-gateway", missing_data="null/UNKNOWN", capacity_unknown=True)

            self.closed("entry")
            saved = self.done(self.execute("restart-entry", {"type": "enter", "plate": "B 303 DEM"})).session_id
            self.done(self.execute("restart-payment", {"type": "pay", "sessionId": saved}))
            self.closed("entry")
            paid = self.request("/sessions/" + saved)["paidBani"]

        with self.server(database):
            self.wait(self.snapshot, lambda value: value.capacity.available == 3)
            restored = self.request("/sessions/" + saved)
            assert restored["status"] == "paid" and restored["paidBani"] == paid
            assert self.command("restart-entry").status == "done"
            self.done(self.submit("restart-payment", {"type": "pay", "sessionId": saved}, replay=True))
            self.settle_exit(saved, "restart-cleanup")
            self.record("restart-preserves-session-payment-and-replay", session_status="paid", paid_bani=paid)

        self.final_space(directory / "final-space.sqlite3")
        self.pending_restart(directory / "uncertain.sqlite3")

    @staticmethod
    def rows(database, query):
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=5)) as connection:
            return connection.execute(query).fetchall()

    @staticmethod
    def capacity(snapshot, expected):
        value = snapshot.capacity
        actual = (value.physical_occupied, value.outstanding_claims, value.available)
        assert not value.reconciliation_required and actual == expected, (actual, expected)
        assert all(count >= 0 for count in actual) and sum(actual) == len(snapshot.slots), actual
        assert sum(slot.occupied is True for slot in snapshot.slots) == value.physical_occupied
        assert all(slot.occupied is not None for slot in snapshot.slots)
        return actual

    def final_space(self, database):
        # Release two real HTTP clients together, then process both admitted commands
        # in one normal simulator cycle before either vehicle can pass.
        with self.server(database, worker_enabled=False) as app:
            cycle = app.state.simulator.cycle

            def execute(identifier, action, *, role="operator"):
                self.submit(identifier, action, role=role)

                def advance():
                    cycle()
                    return self.command(identifier)

                return self.wait(advance, lambda value: value.status not in ("accepted", "executing"))

            for slot in (1, 2, 3):
                self.done(execute(f"occupy-{slot}", {"type": "set-slot-sensor", "slotId": slot,
                                                      "occupied": True}, role="admin"))
            initial = self.capacity(self.snapshot(), (3, 0, 1))
            start = threading.Barrier(2)
            identifiers = ("parallel-1", "parallel-2")

            def submit(identifier):
                start.wait(timeout=5)
                return self.submit(identifier, {"type": "enter", "plate": f"B 20{identifier[-1]} DEM"})

            with ThreadPoolExecutor(max_workers=2) as executor:
                admitted = list(executor.map(submit, identifiers))
            assert [item.status for item in admitted] == ["accepted", "accepted"]
            cycle()
            processed = [self.command(identifier) for identifier in identifiers]
            assert sorted(item.status for item in processed) == ["executing", "rejected"], processed
            winner = next(item for item in processed if item.status == "executing")
            rejected = next(item for item in processed if item.status == "rejected")
            assert rejected.error.code == "INTERLOCK_ACTIVE" and rejected.session_id is None, rejected
            reserved = self.capacity(self.snapshot(), (3, 1, 0))
            assert self.rows(database, "SELECT id, status FROM sessions") == [(winner.session_id, "pending_entry")]
            assert self.rows(database, "SELECT session_id, command_id, state FROM claims") == [
                (winner.session_id, winner.command_id, "held")]

            def advance_entry():
                cycle()
                return self.command(winner.command_id)

            self.done(self.wait(advance_entry, lambda item: item.status != "executing"))
            full = self.capacity(self.snapshot(), (4, 0, 0))
            assert self.rows(database, "SELECT id, status, slot_id FROM sessions") == [(winner.session_id, "active", 4)]
            assert self.rows(database, "SELECT session_id, command_id, state FROM claims") == [
                (winner.session_id, winner.command_id, "accounted")]
            self.done(execute("parallel-pay", {"type": "pay", "sessionId": winner.session_id}))
            self.done(execute("parallel-exit", {"type": "exit", "sessionId": winner.session_id}))
            self.capacity(self.snapshot(), (3, 0, 1))
            self.done(execute("parallel-clear", {"type": "set-all-slot-sensors", "occupied": False}, role="admin"))

            def advance_snapshot():
                cycle()
                return self.snapshot()

            settled = self.wait(advance_snapshot, lambda value: all(b.state == "CLOSED" for b in value.barriers))
            cleaned = self.capacity(settled, (0, 0, 4))
            assert self.rows(database, "SELECT id, status FROM sessions") == [(winner.session_id, "completed")]
            results = [self.command(identifier) for identifier in identifiers]
            assert sorted(item.status for item in results) == ["done", "rejected"]
            claims = self.rows(database, "SELECT session_id, command_id, state FROM claims")
            assert len(claims) == 1 and claims[0][:2] == (winner.session_id, winner.command_id)
            self.record("simultaneous-entries-final-space",
                        results={item.command_id: item.status for item in results}, rejection=rejected.error.code,
                        capacity_fields=["occupied", "held_claims", "available"],
                        initial=initial, reserved=reserved, full=full, cleaned=cleaned,
                        sessions=1, claim_rows=len(claims))

    def pending_restart(self, database):
        identifier = "uncertain-entry"
        posts_before = len(self.posted_commands)
        dispatch_query = "SELECT command_id, node_id, boot_epoch, device_id, sent_at, send_state FROM device_commands"
        simulator_query = "SELECT api_command_id, node_id, boot_epoch, device_id FROM simulator_commands"
        with self.server(database, auto_passage=False):
            self.wait(self.snapshot, lambda value: value.capacity.available == 4)
            self.submit(identifier, {"type": "enter", "plate": "B 404 DEM"})
            # Observe a sent request with the gate open, where automatic passage is disabled.
            self.wait(self.snapshot, lambda value: any(b.id == "entry" and b.state == "OPEN" for b in value.barriers))
            before = self.command(identifier)
            assert before.status == "executing" and before.command_id == identifier
            self.capacity(self.snapshot(), (0, 1, 3))
            dispatch = self.rows(database, dispatch_query)
            simulator = self.rows(database, simulator_query)
            assert len(dispatch) == len(simulator) == 1
            assert dispatch[0][:4] == simulator[0] and dispatch[0][0] == identifier
            assert dispatch[0][4] is not None and dispatch[0][5] == "sent"

        with self.server(database, auto_passage=False):
            restored = self.command(identifier)
            assert restored.command_id == identifier and restored.status == "unknown"
            assert restored.session_id == before.session_id
            snapshot = self.snapshot()
            assert snapshot.capacity.physical_occupied == 0
            assert snapshot.capacity.outstanding_claims == 1
            assert snapshot.capacity.available is None and snapshot.capacity.reconciliation_required
            assert all(slot.occupied is False for slot in snapshot.slots)
            assert self.posted_commands[posts_before:] == [identifier]
            assert self.rows(database, "SELECT id FROM commands") == [(identifier,)]
            assert self.rows(database, dispatch_query) == dispatch
            assert self.rows(database, simulator_query) == simulator
            assert self.rows(database, "SELECT session_id, command_id, state FROM claims") == [
                (before.session_id, identifier, "held")]
            assert self.rows(database, "SELECT id, status, slot_id, entered_at, exited_at FROM sessions") == [
                (before.session_id, "pending_entry", None, None, None)]
            assert self.rows(database, "SELECT kind FROM evidence") == []
            assert self.rows(database, "SELECT passage_json FROM simulator_commands") == [(None,)]
            self.record("pending-command-restart-without-resend", command_id=restored.command_id,
                        before_restart=before.status, after_restart=restored.status,
                        held_claims=snapshot.capacity.outstanding_claims, available=snapshot.capacity.available,
                        reconciliation_required=snapshot.capacity.reconciliation_required, http_post_count=1,
                        device_dispatch_rows=len(dispatch), passage_evidence_rows=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="Optional JSON evidence file; contains no credentials")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Acceptance assertions require Python without optimization")
    # This is a standalone acceptance process, not the user's configured API.
    # Do not inherit hardware/credential/database settings from its terminal.
    for name in list(os.environ):
        if name.startswith("PARKING_"):
            del os.environ[name]
    acceptance = Acceptance()
    started = time.monotonic()
    report = {
        "passed": False, "started_at": datetime.now(timezone.utc).isoformat(),
        "fastapi": fastapi.__version__, "python": platform.python_version(), "uvicorn": uvicorn.__version__,
        "sqlite": sqlite3.sqlite_version, "platform": platform.platform(),
        "source_revision": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "tracked_changes": bool(subprocess.check_output(
            ["git", "status", "--porcelain", "--untracked-files=no"], cwd=ROOT)),
        "script_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "mode": "simulation", "physical_hardware_validated": False, "scenarios": acceptance.results,
    }
    try:
        with tempfile.TemporaryDirectory(prefix="parking-handoff-") as directory:
            acceptance.run(Path(directory))
        report["passed"] = True
    except Exception as error:
        report["failure"] = {"type": type(error).__name__, "message": str(error)}
        raise
    finally:
        report["duration_seconds"] = round(time.monotonic() - started, 2)
        if args.report:
            args.report.parent.mkdir(parents=True, exist_ok=True)
            args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"PASS handoff: {len(acceptance.results)} scenarios, {report['duration_seconds']}s; no physical hardware")



if __name__ == "__main__":
    main()
