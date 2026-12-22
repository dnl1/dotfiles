"""Exercise real MTU resets inside an unprivileged, isolated network namespace."""

from pathlib import Path
import shutil
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]

SCENARIO = r'''
import json
import subprocess
import sys
import time

IP = "/usr/sbin/ip"


def ip(*args):
    return subprocess.check_output([IP, *args], text=True)


def mtu():
    return json.loads(ip("-j", "link", "show", "dev", "eth0"))[0]["mtu"]


def wait_for_mtu(expected):
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        if watcher.poll() is not None:
            raise AssertionError("MTU guard exited: " + watcher.communicate()[1])
        if mtu() == expected:
            return
        time.sleep(0.02)
    raise AssertionError(f"expected MTU {expected}, got {mtu()}")


ip("link", "add", "eth0", "type", "dummy")
ip("link", "set", "dev", "eth0", "mtu", "1280", "up")
ip("address", "add", "192.0.2.2/24", "dev", "eth0")
ip("route", "add", "default", "dev", "eth0")
watcher = subprocess.Popen([sys.executable, sys.argv[1]], stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, text=True)
try:
    wait_for_mtu(1360)
    for reset in (1280, 1200, 1280):
        ip("link", "set", "dev", "eth0", "mtu", str(reset))
        wait_for_mtu(1360)

    ip("link", "set", "dev", "eth0", "mtu", "1500")
    time.sleep(0.2)
    assert mtu() == 1500, "must preserve a larger MTU"

    ip("link", "add", "vpn0", "type", "dummy")
    ip("link", "set", "dev", "vpn0", "up")
    ip("address", "add", "198.51.100.2/24", "dev", "vpn0")
    ip("route", "replace", "default", "dev", "vpn0")
    ip("link", "set", "dev", "eth0", "mtu", "1280")
    time.sleep(0.2)
    assert mtu() == 1280, "must leave eth0 alone when it is not the outbound route"

    ip("route", "replace", "default", "dev", "eth0")
    wait_for_mtu(1360)
finally:
    watcher.terminate()
    watcher.communicate(timeout=3)
'''


@unittest.skipUnless(sys.platform == "linux" and shutil.which("unshare"),
                     "requires Linux network namespaces")
class WslMtuGuardTests(unittest.TestCase):
    def test_repairs_repeated_resets_and_preserves_other_routes(self):
        result = subprocess.run(
            ["unshare", "--user", "--map-root-user", "--net", sys.executable,
             "-c", SCENARIO, str(ROOT / "wsl" / "wsl-mtu-guard.py")],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
