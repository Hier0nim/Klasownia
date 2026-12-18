"""Check or publish the Cytrus site while the caller holds deploy.lock."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def present(path):
    """Include dangling symlinks, and never treat mount errors as absence."""
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def copy_file(source, dest):
    """Copy one regular file, rejecting a conflicting existing destination."""
    if present(dest):
        require(dest.read_bytes() == source.read_bytes(), f'Asset collision: {source}')
    else:
        with source.open('rb') as src, dest.open('xb') as out:
            shutil.copyfileobj(src, out)


def check_tree(path, target=None):
    """Validate regular files and optionally merge them into the fresh candidate."""
    require(stat.S_ISDIR(path.lstat().st_mode), f'Expected directory: {path}')
    if target:
        target.mkdir(exist_ok=True)
        require(stat.S_ISDIR(target.lstat().st_mode), f'Unsafe staging directory: {target}')
    for child in path.iterdir():
        mode = child.lstat().st_mode
        if stat.S_ISDIR(mode):
            check_tree(child, target / child.name if target else None)
        else:
            require(stat.S_ISREG(mode), f'Unsafe web file: {child}')
            if target:
                copy_file(child, target / child.name)


def check_shell(root):
    """Match the manifest emitted by apps/web/vite.config.ts, including ./ for HTML."""
    with (root / 'shell.js').open(encoding='utf-8') as worker:
        line = worker.readline()
    match = re.fullmatch(r'const manifest = (\{.*\});\n', line)
    require(match, 'Missing offline shell manifest')
    manifest = json.loads(match[1])
    require({'./', 'favicon.svg'} <= manifest.keys() and len(manifest) > 2,
            'Incomplete offline shell manifest')
    for name, expected in manifest.items():
        require(name in ('./', 'favicon.svg') or re.fullmatch(r'assets/[\w-]+\.(js|css|woff2)', name),
                f'Unexpected shell path: {name}')
        data = (root / ('index.html' if name == './' else name)).read_bytes()
        digest = base64.b64encode(hashlib.sha256(data).digest()).decode()
        require(data and expected == 'sha256-' + digest, f'Offline integrity mismatch: {name}')
    return manifest


def probe():
    """Compare public entry points with the private build, not the mounted copy."""
    for url, name in [('', 'index.html'), ('shell.js', 'shell.js')]:
        response = subprocess.check_output([
            'curl', '-q', '-fsS', '--max-time', '15', '--write-out', '%{http_code}',
            '-H', 'Cache-Control: no-cache',
            'https://klasownia.pl/' + url,
        ])
        require(response == (build / name).read_bytes() + b'200', f'Public web mismatch: {name}')


def interrupt(signum, frame):
    raise SystemExit(f'Web publish interrupted by signal {signum}')


require(len(sys.argv) == 4 and sys.argv[1] in ('check', 'publish'),
        'Usage: web.py check|publish BUILD CYTRUS_ROOT')
_, action, source, storage = sys.argv
build, mount = Path(source), Path(storage)
for path, raw in [(build, source), (mount, storage)]:
    require(raw != '/' and str(path.resolve(strict=True)) == raw, f'Unsafe directory: {raw}')
require(build != mount and mount not in build.parents and build not in mount.parents,
        'Keep the private build separate from Cytrus')
require(os.access(mount, os.W_OK | os.X_OK), 'Cannot publish on Cytrus')
require(shutil.which('curl'), 'Missing curl')
# Keep relative writes on this filesystem even if the mount is detached.
os.chdir(mount)
subprocess.run(['mountpoint', '-q', '--', storage], check=True)
require(os.path.samefile('.', storage), 'Cytrus mount changed')
live = Path('klasownia')
candidate = Path('.klasownia-staging')
pending = Path('.klasownia-pending')
previous = Path('.klasownia-previous')
if present(previous):
    check_tree(previous)
    require(present(live), 'Restore the previous site before deploying')
for path in (candidate, pending):
    require(not present(path), f'Inspect interrupted web deployment: {path}')
check_tree(build)
build_manifest = check_shell(build)
existing = present(live)
same_build = False
previous_assets = []
if existing:
    check_tree(live)
    require(not any(live.iterdir()) or (live / 'index.html').is_file(),
            'Expected an empty or existing web root')
    if present(live / 'shell.js'):
        live_manifest = check_shell(live)
        if live_manifest == build_manifest:
            # Re-deploying the same build keeps the previous build's assets.
            same_build = True
        else:
            # The old manifest lists only the previous build's hashed assets.
            previous_assets = [name for name in live_manifest if name.startswith('assets/')]
if action == 'check':
    sys.exit(0)

# Only stage static files. The private deployment may run under umask 077.
os.umask(0o022)
candidate.mkdir()
try:
    check_tree(build, candidate)
    if same_build:
        check_tree(live / 'assets', candidate / 'assets')
    else:
        for name in previous_assets:
            copy_file(live / name, candidate / name)
    check_shell(candidate)
except BaseException:
    shutil.rmtree(candidate)
    raise

# Switch whole directories so the worker and HTML never come from mixed builds.
# If restoration fails, leave both trees in place for manual recovery.
signals = (signal.SIGHUP, signal.SIGTERM, signal.SIGINT)
for sig in signals:
    signal.signal(sig, interrupt)
try:
    if existing:
        live.rename(pending)
    candidate.rename(live)
    probe()
except BaseException:
    for sig in signals:
        signal.signal(sig, signal.SIG_IGN)
    if not present(candidate) and present(live) and (not existing or present(pending)):
        live.rename(candidate)
    if present(pending):
        pending.rename(live)
    shutil.rmtree(candidate)
    raise
if existing:
    if present(previous):
        shutil.rmtree(previous)
    pending.rename(previous)
