#!/usr/bin/env python3
"""PTY driver for the first-account password prompt regressions.

Usage: pty_password_runner.py <mode> <node> <script> <cwd> <email> <name> <target-db> <password>
Modes: normal | no-stty | cancel
Prints one JSON line (transcript is redacted) describing the child outcome.
The secret is compared inside this helper only; it is never printed.
"""

import json
import os
import pty
import select
import signal
import subprocess
import sys
import termios
import time

mode, node, script, cwd, email, name, target, password = sys.argv[1:9]

env = dict(os.environ)
if mode == "no-stty":
    env["PATH"] = "/nonexistent"

master, slave = pty.openpty()
os.set_blocking(master, False)
proc = subprocess.Popen(
    [
        node,
        script,
        "--email", email,
        "--name", name,
        "--confirm-email-verified",
        "--confirm-target", target,
    ],
    stdin=slave,
    stdout=slave,
    stderr=slave,
    cwd=cwd,
    env=env,
    close_fds=True,
    start_new_session=True,
)

transcript = b""
sent = 0
cancel_sent = False
deadline = time.time() + 45

def prompts_seen(data: bytes) -> int:
    return data.count(b"account password:") + data.count(b"Confirm password:")

def drain() -> None:
    global transcript
    end = time.time() + 2
    while time.time() < end:
        try:
            chunk = os.read(master, 4096)
        except BlockingIOError:
            time.sleep(0.05)
            continue
        except OSError:
            return
        if not chunk:
            return
        transcript += chunk

while time.time() < deadline:
    if proc.poll() is not None:
        drain()
        break
    ready, _, _ = select.select([master], [], [], 0.2)
    if ready:
        try:
            chunk = os.read(master, 4096)
        except OSError:
            chunk = b""
        transcript += chunk
    seen = prompts_seen(transcript)
    if mode == "cancel" and seen >= 2 and not cancel_sent:
        os.kill(proc.pid, signal.SIGINT)
        cancel_sent = True
    elif seen > sent and not (mode == "cancel" and sent >= 1):
        os.write(master, (password + "\r").encode())
        sent += 1
else:
    proc.kill()

try:
    exit_code = proc.wait(timeout=10)
except subprocess.TimeoutExpired:
    proc.kill()
    exit_code = proc.wait(timeout=10)
drain()

try:
    attrs = termios.tcgetattr(slave)
    echo_restored = bool(attrs[3] & termios.ECHO)
except Exception:
    echo_restored = False

result = {
    "mode": mode,
    "exitCode": exit_code,
    "signal": -exit_code if exit_code < 0 else None,
    "passwordInTranscript": password.encode() in transcript,
    "echoRestored": echo_restored,
    "promptsSeen": prompts_seen(transcript),
    "transcriptRedacted": transcript.decode("utf-8", "replace")
    .replace(password, "<redacted>")[-600:],
}
print(json.dumps(result))
