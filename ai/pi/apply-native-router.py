#!/usr/bin/env python3
"""Reconcile the native pilot's tested patches without replacing unknown source."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time


def digest(data):
    return hashlib.sha256(data).hexdigest()


def apply(agent_dir, source=None):
    agent_dir = Path(agent_dir).resolve()
    source = Path(source or Path(__file__).resolve().parent / 'extensions/native-router').resolve()
    version = (agent_dir / 'install/current-version').read_text().strip()
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', version):
        raise RuntimeError('Invalid managed Pi version')
    roots = {
        'pi': (agent_dir / 'install/releases' / version / 'node_modules/@earendil-works/pi-coding-agent', 'dist/core/agent-session.js'),
        'bridge': (agent_dir / 'npm/node_modules/pi-claude-bridge', 'src/transcript.ts'),
    }
    manifest = json.loads((source / 'safety-patches.json').read_text())
    if set(manifest) != set(roots):
        raise RuntimeError('Invalid native router patch manifest')
    changes = []
    with tempfile.TemporaryDirectory(prefix='native-router-patches-') as temporary:
        for key, (root, relative) in roots.items():
            spec = manifest[key]
            actual_version = json.loads((root / 'package.json').read_text())['version']
            if actual_version != spec['version'] or (key == 'pi' and version != actual_version):
                raise RuntimeError(f'Unsupported {key} version {actual_version}; revalidate native router patches before activating')
            if spec['path'] != relative or Path(spec['patch']).name != spec['patch']:
                raise RuntimeError('Invalid native router patch path')
            target = root / relative
            original = target.read_bytes()
            if digest(original) == spec['patched_sha256']:
                continue
            if digest(original) != spec['original_sha256']:
                raise RuntimeError(f'Unknown source hash: {target}; local changes left untouched')
            stage = Path(temporary) / key
            staged = stage / relative
            staged.parent.mkdir(parents=True)
            shutil.copy2(target, staged)
            subprocess.run(['patch', '--batch', '--forward', '-p1', '-i', str(source / spec['patch'])],
                           cwd=stage, check=True, capture_output=True, text=True)
            patched = staged.read_bytes()
            if digest(patched) != spec['patched_sha256']:
                raise RuntimeError(f'Patched hash mismatch: {target}')
            changes.append((key, relative, target, original, patched))
        for _, _, target, original, _ in changes:
            if target.read_bytes() != original:
                raise RuntimeError(f'Source changed during patch preparation: {target}')
        backup = agent_dir / 'backups' / f'native-router-{time.time_ns()}'
        for key, relative, target, original, patched in changes:
            saved = backup / key / relative
            saved.parent.mkdir(parents=True, exist_ok=True)
            saved.write_bytes(original)
            fd, temporary_file = tempfile.mkstemp(prefix='.native-router-', dir=target.parent)
            try:
                with os.fdopen(fd, 'wb') as output:
                    output.write(patched)
                shutil.copymode(target, temporary_file)
                os.replace(temporary_file, target)
            finally:
                if os.path.exists(temporary_file):
                    os.unlink(temporary_file)
    return [str(target) for _, _, target, _, _ in changes]


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('agent_dir', type=Path)
    args = parser.parse_args()
    changed = apply(args.agent_dir)
    print('Native router safety patches: ' + (', '.join(changed) if changed else 'already current'))
