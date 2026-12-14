# Run the API with Docker Compose

From the repo root on Linux, use a local Docker Engine and Compose v2.
The .NET image runs as UID 1654. Give it private directories for SQLite and
Data Protection keys. Set `KLASOWNIA_PORT` to a free loopback port.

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
