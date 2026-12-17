"""Activate one checked release from a private upload under ~/apps/klasownia."""

from contextlib import closing
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import platform
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile


stage = Path(__file__).parent
root = Path.cwd()
metadata = ('compose.yaml', 'image.id', 'release')


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def private(path, directory=True):
    """Check ownership and mode without following symlinks."""
    info = path.lstat()
    mode = stat.S_IFDIR | 0o700 if directory else stat.S_IFREG | 0o600
    require(info.st_uid == os.getuid() and info.st_mode == mode, f'Check owner and mode: {path}')


def compose(*args):
    """Check the candidate settings without replacing the installed .env."""
    return subprocess.check_output([
        'docker', 'compose', '-p', 'klasownia', '--project-directory', root,
        '--env-file', stage / '.env', '-f', stage / 'compose.yaml', *args,
    ], text=True).strip()


def check_config():
    """Read the rendered port and settings without printing the mail key or sourcing .env."""
    service = json.loads(compose('config', '--format', 'json'))['services']['api']
    require(1024 <= int(service['ports'][0]['published']) <= 65535, 'Invalid API port')
    settings = service['environment']
    try:
        ipaddress.ip_address(settings.get('KnownProxy'))
    except ValueError:
        sys.exit('Set KnownProxy to the trusted proxy address')
    for key in ('Brevo__ApiKey', 'Brevo__SenderEmail'):
        require((settings.get(key) or '').strip(), f'Missing {key}')


def installed_image():
    """Return the writer's image ID, or None only for an empty installation."""
    containers = compose('ps', '-aq').splitlines()
    if not os.path.lexists('release'):
        for path in ('image.id', 'compose.yaml', 'backups', 'key-backups', 'infra/mikrus/data', 'infra/mikrus/keys'):
            require(not os.path.lexists(path), 'Incomplete deployment state')
        require(not containers and not any(Path('data').iterdir()) and not any(Path('keys').iterdir()),
                'First install requires empty mounts and no project containers')
        return None

    require(len(containers) == 1, 'Expected one Klasownia container')
    # Check the writer, not just the files left by the last deployment.
    writer, = json.loads(subprocess.check_output(['docker', 'container', 'inspect', containers[0]]))
    require(writer['Config']['Labels']['com.docker.compose.service'] == 'api' and writer['State']['Running'],
            'Expected the running API')
    binds = {m['Destination']: m['Source'] for m in writer['Mounts'] if m['Type'] == 'bind'}
    require(binds == {'/data': str(root / 'data'), '/keys': str(root / 'keys')}, 'Unexpected API mounts')
    for name in (*metadata, 'data/klasownia.db'):
        path = Path(name)
        require(not path.is_symlink() and path.is_file() and path.stat().st_size, f'Invalid {name}')
    require(writer['Image'] == Path('image.id').read_text().strip(), 'Unexpected running image')
    require(re.fullmatch('[0-9a-f]{40}', Path('release').read_text().strip()), 'Invalid installed release')
    require(any(Path('keys').glob('key-*.xml')), 'Missing key ring')
    for folder in (Path('backups'), Path('key-backups')):
        folder.mkdir(mode=0o700, exist_ok=True)
        private(folder)
    # Leave space for a backup, a disposable migration and WAL growth.
    size = sum(p.lstat().st_size for name in ('data', 'keys') for p in Path(name).iterdir())
    require(shutil.disk_usage(root).free > 3 * size + 256 * 1024**2, 'Insufficient space for restore')
    return writer['Image']


def load_image(release, previous):
    """Keep the old image even when a rebuild overwrites the same Git tag."""
    require(platform.machine() == 'x86_64', 'Expected an x86-64 host')
    if previous:
        subprocess.run(['docker', 'image', 'tag', previous, 'klasownia-api:previous'], check=True)
    tag = f'klasownia-api:{release}'
    loaded = subprocess.check_output(['docker', 'image', 'load', '-i', stage / 'api.tar.gz'], text=True)
    require(f'Loaded image: {tag}' in loaded.splitlines(), 'Expected release tag missing from archive')
    # Docker's classic and containerd stores can assign different IDs to the same image.
    image, target = subprocess.check_output([
        'docker', 'image', 'inspect', '-f', '{{.Id}} {{.Os}}/{{.Architecture}}', tag,
    ], text=True).split()
    require(target == 'linux/amd64', 'Wrong image platform')
    require(re.fullmatch('sha256:[0-9a-f]{64}', image), 'Invalid image ID')
    (stage / 'image.id').write_text(image + '\n')


def backup():
    """Snapshot the stopped writer, including committed pages still in the WAL."""
    snapshot = Path(tempfile.mkdtemp(dir='backups', prefix='upgrade.'))
    keys = Path('key-backups') / snapshot.name
    keys.mkdir()
    for name in metadata:
        shutil.copyfile(name, snapshot / name)
    for key in Path('keys').iterdir():
        require(not key.is_symlink() and key.is_file() and key.stat().st_size, 'Invalid key ring entry')
        copy = keys / key.name
        shutil.copyfile(key, copy)
        require(copy.read_bytes() == key.read_bytes(), 'Key backup verification failed')

    database = snapshot / 'klasownia.db'
    with closing(sqlite3.connect('file:data/klasownia.db?mode=ro', uri=True)) as source:
        with closing(sqlite3.connect(database)) as target:
            source.backup(target)
    with closing(sqlite3.connect(f'file:{database}?immutable=1', uri=True)) as check:
        require(check.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'Damaged backup')
        require(not check.execute('PRAGMA foreign_key_check').fetchone(), 'Broken references')
        require(check.execute('SELECT 1 FROM EmailLookupKeys WHERE WrappedKey IS NOT NULL').fetchone(),
                'Missing email lookup key')
    subprocess.run(['bash', stage / 'verify-restore.sh', 'klasownia', database, keys], check=True)
    (snapshot / 'verified').touch()


def probe(url, *args):
    """Allow Kestrel time to start after Docker opens the port."""
    return subprocess.check_output([
        'curl', '-q', '--noproxy', '*', '-fsS', '--retry', '10', '--retry-all-errors',
        '--retry-delay', '1', '--retry-max-time', '30', '--max-time', '5', *args, url,
    ], text=True).strip()


def activate(release, mount):
    """Restart the old writer only if migration has not begun."""
    pending = Path('pending')
    require(not os.path.lexists(pending), 'Inspect the interrupted deployment before retrying')
    check_config()
    previous = installed_image()
    site = [stage / 'web', mount]
    subprocess.run(['python3', '-I', stage / 'web.py', 'check', *site], check=True)
    load_image(release, previous)
    pending.write_text(release + '\n')
    if previous:
        try:
            compose('stop', 'api')
            require(not compose('ps', '-q'), 'A project container is still running')
            backup()
        except BaseException:
            # Start never recreates a container. A failed restart keeps the marker.
            compose('start', 'api')
            pending.unlink()
            raise

    # From here a failed release needs inspection, not an automatic downgrade.
    try:
        compose('up', '-d', '--force-recreate', '--no-build', '--pull', 'never', 'api')
        address = compose('port', 'api', '8080')
        require(re.fullmatch(r'127\.0\.0\.1:\d+', address), 'Invalid API binding')
        require(probe(f'http://{address}/api/health') == 'Healthy', 'API health check failed')
        status = probe('https://api.klasownia.pl/api/auth/csrf', '-o', '/dev/null', '-w', '%{http_code}',
                       '-H', 'Origin: https://klasownia.pl')
        require(status == '200', 'HTTPS proxy check failed')
    except BaseException:
        compose('rm', '--stop', '--force', 'api')
        raise
    # Keep the running API's metadata even if the site switch fails and SSH removes the upload.
    for name in ('.env', 'compose.yaml', 'image.id'):
        (stage / name).replace(name)
    subprocess.run(['python3', '-I', stage / 'web.py', 'publish', *site], check=True)
    pending.replace('release')


if __name__ == '__main__':
    os.umask(0o077)
    _, release, mount = sys.argv
    require(re.fullmatch('[0-9a-f]{40}', release), 'Invalid release')
    require(os.getuid() and root == Path.home() / 'apps/klasownia', 'Wrong deployment account or directory')
    require(stage.parent == root and stage.resolve(strict=True) == stage, 'Expected a private upload directory')
    for path in (root, stage, Path('data'), Path('keys')):
        private(path)
    private(stage / '.env', directory=False)
    if os.path.lexists('.env'):
        private(Path('.env'), directory=False)
    os.environ.update(RELEASE_ID=release, KLASOWNIA_UID=str(os.getuid()), KLASOWNIA_GID=str(os.getgid()))
    with open('deploy.lock', 'a', opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW)) as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        activate(release, mount)
