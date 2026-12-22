"""Exercise the installed highlighter with synthetic input, without shell history."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = Path.home() / ".oh-my-zsh/custom/plugins/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
SAMPLES = ["conta=demo", "export conta=demo", "printf %s $conta", 'printf %s "$conta"', "printf %s ${conta}"]


class ZshHighlightingTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("zsh") and PLUGIN.is_file(), "requires zsh-syntax-highlighting")
    def test_variables_have_explicit_readable_colors(self):
        script = r'''
zmodload zsh/zle
source "$1"
source "$2"
ZSH_HIGHLIGHT_HIGHLIGHTERS=(main)
for sample in 'conta=demo' 'export conta=demo' 'printf %s $conta' 'printf %s "$conta"' 'printf %s ${conta}'; do
  (
    typeset -a region_highlight=()
    BUFFER=$sample CURSOR=$#sample PREBUFFER='' WIDGET=self-insert
    PENDING=0 KEYS_QUEUED_COUNT=0 REGION_ACTIVE=0 MARK=0
    _zsh_highlight
    print -r -- "CASE:$sample"
    print -rl -- "${region_highlight[@]}"
  )
done
'''
        with tempfile.TemporaryDirectory() as home:
            result = subprocess.run(
                ["zsh", "-df", "-c", script, "test", str(PLUGIN), str(ROOT / "ai/shell/devenv.zsh")],
                env={"HOME": home, "PATH": os.defpath, "TERM": "xterm-256color", "COLORTERM": "truecolor"},
                capture_output=True, text=True, check=True, timeout=10,
            )
        self.assertEqual(result.stderr, "")
        cases = {}
        for line in result.stdout.splitlines():
            if line.startswith("CASE:"):
                sample = line[5:]
                cases[sample] = []
            elif line:
                start, end, style = line.split(maxsplit=2)
                cases[sample].append((int(start), int(end), style))
        self.assertEqual(list(cases), SAMPLES)
        for sample, regions in cases.items():
            start = sample.index("conta")
            for position in range(start, start + len("conta")):
                color = None
                bold = False
                for begin, end, style in regions:
                    if begin <= position < end:
                        for attribute in style.split(","):
                            if attribute == "none":
                                color = None
                                bold = False
                            elif attribute.startswith("fg="):
                                color = attribute[3:]
                            elif attribute == "bold":
                                bold = True
                with self.subTest(sample=sample, position=position):
                    self.assertRegex(color or "", r"^#[0-9a-fA-F]{6}$", "variable inherits terminal palette")
                    self.assertTrue(bold, "variable text must remain bold")
                    luminances = []
                    for value in (color, "#1e1e2e"):
                        channels = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
                        linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
                        luminances.append(sum(c * weight for c, weight in zip(linear, (0.2126, 0.7152, 0.0722))))
                    self.assertGreaterEqual((luminances[0] + 0.05) / (luminances[1] + 0.05), 15)


if __name__ == "__main__":
    unittest.main()
