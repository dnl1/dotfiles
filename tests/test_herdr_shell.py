import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("zsh"), "requires zsh")
class HerdrShellTest(unittest.TestCase):
    def test_herdr_started_from_a_rex_terminal_never_inherits_its_rex_variables(self):
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory) / "herdr"
            fake.write_text('#!/bin/sh\nenv | grep "^REX_" | sort\nprintf "args:"; printf " [%s]" "$@"; echo\nexit 3\n')
            fake.chmod(0o755)
            env = {"PATH": f"{directory}:/usr/bin:/bin", "HOME": directory, "REX_BLOCK": "block:outer",
                   "REX_SERVER": "unix:/tmp/rex.sock", "REX_APP": "com.superlogical.rex", "REX_BIN_DIR": "/opt/rex"}
            script = 'source "$1"; herdr server "two words"; print -r -- "status=$? caller=$REX_BLOCK"'
            result = subprocess.run(["zsh", "-f", "-c", script, "test", str(ROOT / "ai/shell/herdr.zsh")],
                                    env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.stderr, "")
        self.assertEqual(result.stdout, "args: [server] [two words]\nstatus=3 caller=block:outer\n")


if __name__ == "__main__":
    unittest.main()
