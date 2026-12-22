# Klasownia

Klasownia is a browser app for teachers. Use it to draw names, make teams,
run matches and timers, and share tasks through Paczkomat lockers.

## Run locally

Use Node 24 with npm. From the repo root:

```sh
npm ci
npm run dev
```

Open the URL Vite prints. On Nix, `devenv shell` provides Node 24.
If you use direnv, run `direnv allow` once.

## Build and host

Run `npm run build` and serve `apps/web/dist` as a static site over HTTP or
HTTPS. You can host it at `/` or under a path such as `/school/`.

See [development](docs/development.md) for the repo map and checks.

## License

[GNU AGPL v3](LICENSE) and
[third-party notices](apps/web/public/THIRD-PARTY-NOTICES.txt).
