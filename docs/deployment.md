# Run the API with Docker Compose

From the repo root on Linux, use a local Docker Engine and Compose v2.
The .NET image runs as UID 1654. Give it private directories for SQLite and
Data Protection keys. Set `KLASOWNIA_PORT` to a free loopback port.

To send email codes, set `Brevo__ApiKey` and `Brevo__SenderEmail` in
`infra/mikrus/.env` before startup. Use a verified Brevo sender address.
Keep the file private (mode `600`) and avoid logging `docker compose config`
output because it includes the key. Without both settings, the API sends no mail.

```sh
cd infra/mikrus
sudo install -d -m 700 -o 1654 -g 1654 data keys
export KLASOWNIA_PORT=5187
docker compose up --build -d
```

After startup, check for `Healthy` in the same shell.

```sh
curl -fsS "http://127.0.0.1:$KLASOWNIA_PORT/api/health"
```

Run `docker compose down` in `infra/mikrus`
to stop the API. Back up `keys/` separately from `data/`. Losing old keys
makes the documents they protect unreadable.

## Mikrus routing

The Compose commands above run the API locally. SSH deployment to Mikrus is
disabled because the script cannot verify a backup.

Keep the static site on Cytr.us. The proxy for `https://api.klasownia.pl`
must forward WebSocket upgrades to the API.

Keep `KLASOWNIA_BIND=127.0.0.1` unless the operator confirms the proxy needs
another address. `0.0.0.0` exposes plain HTTP on all IPv4 interfaces.

Leave `KnownProxy` unset unless you know the IP address of the proxy that
connects directly to the API. Set it to that IP only if you trust the proxy
to confirm that the browser used HTTPS.
