"""Check actual terminal prompt/line/EOF for a compiled interactive sample."""
import os
import pty
import select
import subprocess
import sys
import time

app, name = sys.argv[1:]
master, slave = pty.openpty()
proc = subprocess.Popen([app], stdin=slave, stdout=slave, stderr=slave)
os.close(slave)
out = bytearray()

def wait_for(text):
    end = time.monotonic() + 10
    while text not in out:
        remaining = end - time.monotonic()
        if remaining <= 0 or not select.select([master], [], [], remaining)[0]:
            raise AssertionError(f"Missing {text!r}: {out!r}")
        out.extend(os.read(master, 4096))

try:
    assert name == "line.c"
    wait_for(b"Name? ")
    os.write(master, b"CF\n")
    wait_for(b"Hello CF")
    assert proc.wait(timeout=10) == 0
finally:
    if proc.poll() is None:
        proc.kill()
        proc.wait()
    os.close(master)
