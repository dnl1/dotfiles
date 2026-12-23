"""Offline installation checks for the native router's pinned safety patches."""
import difflib
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('native_patches', ROOT / 'ai/pi/apply-native-router.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class NativePatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.agent = self.root / 'home with spaces/.pi/agent'
        self.source = self.root / 'patch source'
        self.source.mkdir()
        (self.agent / 'install').mkdir(parents=True)
        (self.agent / 'install/current-version').write_text('1.11.0\n')
        self.roots = {
            'pi': self.agent / 'install/releases/1.11.0/node_modules/@earendil-works/pi-coding-agent',
            'bridge': self.agent / 'npm/node_modules/pi-claude-bridge',
        }
        self.manifest = {}
        self.targets = []
        for key, relative, version in [('pi', 'dist/core/agent-session.js', '1.11.0'), ('bridge', 'src/transcript.ts', '0.9.3')]:
            root = self.roots[key]
            target = root / relative
            target.parent.mkdir(parents=True)
            (root / 'package.json').write_text(json.dumps({'version': version}))
            before = f'{key} before\n'
            after = f'{key} after\n'
            target.write_text(before)
            target.chmod(0o644)
            patch = key + '.patch'
            (self.source / patch).write_text(''.join(difflib.unified_diff(before.splitlines(True), after.splitlines(True), fromfile='a/' + relative, tofile='b/' + relative)))
            self.manifest[key] = {'version': version, 'path': relative, 'patch': patch,
                                  'original_sha256': hashlib.sha256(before.encode()).hexdigest(),
                                  'patched_sha256': hashlib.sha256(after.encode()).hexdigest()}
            self.targets.append(target)
        self.save_manifest()

    def save_manifest(self):
        (self.source / 'safety-patches.json').write_text(json.dumps(self.manifest))

    def apply(self):
        return installer.apply(self.agent, self.source)

    def test_fresh_apply_idempotence_and_backups(self):
        self.assertEqual(len(self.apply()), 2)
        for key, target in zip(self.roots, self.targets):
            self.assertEqual(target.read_text(), f'{key} after\n')
            self.assertEqual(target.stat().st_mode & 0o777, 0o644)
        backups = list((self.agent / 'backups').glob('native-router-*'))
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / 'pi/dist/core/agent-session.js').read_text(), 'pi before\n')
        times = [p.stat().st_mtime_ns for p in self.targets]
        self.assertEqual(self.apply(), [])
        self.assertEqual(times, [p.stat().st_mtime_ns for p in self.targets])
        self.assertEqual(len(list((self.agent / 'backups').glob('native-router-*'))), 1)

    def test_unknown_second_file_hash_leaves_both_untouched(self):
        self.targets[1].write_text('local edit\n')
        with self.assertRaisesRegex(RuntimeError, 'hash'):
            self.apply()
        self.assertEqual(self.targets[0].read_text(), 'pi before\n')
        self.assertEqual(self.targets[1].read_text(), 'local edit\n')
        self.assertFalse((self.agent / 'backups').exists())

    def test_unknown_version_is_rejected_before_writes(self):
        (self.roots['bridge'] / 'package.json').write_text('{"version":"9.9.9"}')
        with self.assertRaisesRegex(RuntimeError, 'version'):
            self.apply()
        self.assertEqual(self.targets[0].read_text(), 'pi before\n')
        self.assertFalse((self.agent / 'backups').exists())

    def test_invalid_patch_or_patched_hash_leaves_installation_untouched(self):
        self.manifest['bridge']['patched_sha256'] = '0' * 64
        self.save_manifest()
        with self.assertRaisesRegex(RuntimeError, 'hash'):
            self.apply()
        self.assertEqual(self.targets[0].read_text(), 'pi before\n')
        self.assertFalse((self.agent / 'backups').exists())

    def test_reinstall_of_one_original_file_is_repaired(self):
        self.apply()
        self.targets[1].write_text('bridge before\n')
        self.assertEqual(len(self.apply()), 1)
        self.assertEqual(self.targets[0].read_text(), 'pi after\n')
        self.assertEqual(self.targets[1].read_text(), 'bridge after\n')


if __name__ == '__main__':
    unittest.main()
