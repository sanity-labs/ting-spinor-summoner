"""Offline integration test. Requires ting, tingd, spinor and node on PATH."""

import contextlib
import json
import os
import secrets
import socket
import subprocess as sp
import tempfile
import time
from pathlib import Path


def wait(probe):
    for _ in range(150):
        if result := probe():
            return result
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {probe}")


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(5)
        except sp.TimeoutExpired:
            process.kill()
            process.wait()


def test():
    with tempfile.TemporaryDirectory(dir="/tmp") as td, contextlib.ExitStack() as stack:
        root = Path(td)
        (root / "run").mkdir(mode=0o700)
        workspace = "testws234567"
        env = {
            "HOME": td,
            "PATH": os.environ["PATH"],
            "TING_CONFIG_DIR": td + "/keys",
            "SPINOR_RUNTIME_DIR": td + "/run",
            "SPINOR_DATA_DIR": td + "/data",
            "TING_ADMIN_TOKEN": secrets.token_hex(32),
        }

        def launch(args, **kwargs):
            proc = sp.Popen(args, env=env, cwd=td, **kwargs)
            stack.callback(stop, proc)
            return proc

        daemon = launch(
            ["tingd", "--data-dir", td + "/tingd", "--listen", "127.0.0.1:0"],
            stderr=sp.PIPE,
            text=True,
        )
        env["TING_URL"] = daemon.stderr.readline().split()[-1]

        def cli(*args, identity=None):
            actor = ["--identity", identity] if identity else []
            return json.loads(
                sp.check_output(
                    ["ting", "--json", *actor, *args], env=env, cwd=td, stdin=sp.DEVNULL, timeout=10
                )
            )

        env["TING_TOKEN"] = cli("token", "mint", "--label", "test")["token"]
        del env["TING_ADMIN_TOKEN"]
        launch(["spinor", "controller", "--workspace", workspace])
        path = root / "run" / workspace / "controller.sock"
        wait(path.exists)
        sock = stack.enter_context(socket.socket(socket.AF_UNIX))
        sock.settimeout(12)
        sock.connect(str(path))
        wire = stack.enter_context(sock.makefile("rwb", buffering=0))

        def rpc(op, **params):
            wire.write(
                (
                    json.dumps({"jsonrpc": "2.0", "id": 1, "method": op, "params": params}) + "\n"
                ).encode()
            )
            while True:
                row = json.loads(wire.readline())
                if row.get("id") == 1:
                    assert "error" not in row, row
                    return row["result"]

        rpc("initialize")
        config = """
version = 1
[providers.test]
protocol = "openai-chat"
adapter = "generic-openai-chat"
anonymous = true
base_url = "http://127.0.0.1:1/v1"
[mcp_servers.crew]
transport = "stdio"
command = "ting"
args = ["mcp"]
"""
        for role in ("epic", "frontier", "workhorse", "flash"):
            config += f'\n[roles.{role}]\nprovider="test"\nmodel="fake"\ncontext_window_tokens=65536\nmax_output_tokens=4096\n'
        rpc("config.set", toml=config)
        env.update(
            SPINOR_WORKSPACE=workspace, TING_MCP_ID="crew", SUMMONER_KEYS=secrets.token_hex(64)
        )
        main = str(Path(__file__).resolve().with_name("main.mjs"))
        # Drop the first successful reply after the daemon commits it. The service
        # must replay the command without duplicating the session, prompt or reply.
        fault = root / "drop.mjs"
        fault.write_text("""
import { writeFileSync } from 'node:fs'
const send = globalThis.fetch
let attempts = 0, lostDismissal = false
globalThis.fetch = async (url, init) => {
  const response = await send(url, init)
  if (!lostDismissal && url.pathname.endsWith('/dismissed') && init.method === 'PUT' && response.ok) {
    lostDismissal = true
    await response.text()
    throw new Error('Simulated lost dismissal response')
  }
  if (url.pathname.endsWith('/messages') && JSON.parse(init.body).result?.summoned) {
    if (++attempts === 1) {
      await response.text()
      throw new Error('Simulated lost reply')
    }
    if (response.ok) writeFileSync('replayed', 'ok')
  }
  return response
}
""")
        service = launch(["node", "--import", str(fault), main])
        wait(lambda: cli("services")["items"])
        tid = cli("create", "--title", "Engineering", "--slug", "engineering")["id"]

        def caller(*args):
            return cli(*args, identity="caller")

        iam = caller("join", tid, "--name", "Curious Jay")["actor_id"]
        caller("send", "--in", tid, "--to", "spinor", "--tldr", "summon")

        def summon(*args):
            return caller("commands", "spinor", "summon", "--in", tid, *args)["reference"]

        def replies():
            return caller("feed", "poll", "--after", "0")

        summon("--name", " ")
        wait(replies)
        assert not rpc("session.list")["sessions"]
        ref = summon(
            "--name", "Orca", "--description", "Maintainer", "--prompt", "Inspect /projects."
        )
        wait((root / "replayed").exists)
        received = replies()["events"]
        assert len(received) == 2 and received[1]["result"] == {"summoned": True}
        assert received[1]["reply_to"] == ref
        sessions = rpc("session.list")["sessions"]
        assert len(sessions) == 1 and sessions[0]["alias"] == "summon:" + ref, sessions
        sid = sessions[0]["session_id"]
        actor = cli("status", identity="spinor:" + sid)
        assert actor["name"] == "Orca" and [t["id"] for t in actor["joined"]] == [tid], actor

        def history(session=sid):
            return str(
                rpc("session.call", session=session, method="history.page", params={"view": "chat"})
            )

        wait(lambda: "Ting connected" in history())
        log = history()
        assert f"Curious Jay ({iam})" in log and f"ting send --in {tid} --to {iam}" in log
        assert log.count("Inspect /projects.") == 1, log
        summon()
        wait(lambda: len(replies()["events"]) >= 3)
        sessions = rpc("session.list")["sessions"]
        assert len(sessions) == 2

        def lifecycle(op, target):
            ref = caller("commands", "spinor", op, "--iam", target, "--in", tid)["reference"]
            return wait(
                lambda: next(
                    (e["result"] for e in replies()["events"] if e.get("reply_to") == ref), None
                )
            )

        def status():
            return cli("status", identity="spinor:" + sid)

        def state():
            return next(
                row["state"] for row in rpc("session.list")["sessions"] if row["session_id"] == sid
            )

        assert lifecycle("dismiss", iam) == {"error": "not_managed"}
        other = rpc("session.create", alias="unmanaged")["session_id"]
        wait(lambda: "Ting connected" in history(other))
        unmanaged = cli("status", identity="spinor:" + other)["actor_id"]
        assert lifecycle("dismiss", unmanaged) == {"error": "not_managed"}
        assert cli("status", identity="spinor:" + other)["connected"]

        target = actor["actor_id"]
        for _ in range(2):
            assert lifecycle("dismiss", target) == {"iam": target, "dismissed": True}
            assert state() == "dismissed"
            assert status()["dismissed"] and not status()["connected"]
        for _ in range(2):
            assert lifecycle("recall", target) == {"iam": target, "dismissed": False}
            assert state() == "running"
            wait(lambda: status()["connected"])
            assert not status()["dismissed"] and status()["actor_id"] == target
        # The reply to a self-dismissal cannot be delivered. Recall must still run.
        cli("commands", "spinor", "dismiss", "--iam", target, "--in", tid, identity="spinor:" + sid)
        wait(lambda: status()["dismissed"])
        assert lifecycle("recall", target) == {"iam": target, "dismissed": False}
        wait(lambda: status()["connected"])
        assert history().count("Inspect /projects.") == 1
        assert service.poll() is None
        for session in rpc("session.list")["sessions"]:
            rpc("session.stop", session=session["session_id"])
        print(
            "Passed summon, default options, prompt delivery, replay, ownership, dismiss and recall"
        )


if __name__ == "__main__":
    test()
