{
  config,
  pkgs,
  ...
}:

let
  apiPort = config.processes.api.ports.http.value;
  apiOrigin = "http://127.0.0.1:${toString apiPort}";
  webOrigin = "https://localhost:5174";
in
{
  # Node 24 LTS includes npm. Install dependencies with npm; devenv does not
  # run npm install on shell entry.
  packages = [
    pkgs.nodejs_24
    pkgs.dotnet-sdk_10
    pkgs.openssl
    pkgs.curl
  ];

  processes.api.ports.http.allocate = 58441;
  processes.api.ready = {
    http.get = {
      port = apiPort;
      path = "/api/health";
    };
    period = 1;
  };
  processes.api.exec = ''
    set -eu
    umask 077
    state="$DEVENV_STATE/klasownia"
    mkdir -p "$state/keys" "$state/mail"
    export DOTNET_ENVIRONMENT=Devenv ASPNETCORE_ENVIRONMENT=Devenv
    export DOTNET_WATCH_SUPPRESS_BROWSER_REFRESH=1 DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER=1
    # Vite handles static files. The API has no static asset manifest.
    export DOTNET_WATCH_SUPPRESS_STATIC_FILE_HANDLING=1
    export DOTNET_GENERATE_ASPNET_CERTIFICATE=false
    export ASPNETCORE_URLS=${apiOrigin}
    export KnownProxy=127.0.0.1 WebOrigin=${webOrigin}
    export ConnectionStrings__Klasownia="Data Source=$state/klasownia.db"
    export DataProtection__KeysPath="$state/keys" MailPickupPath="$state/mail"
    export Logging__LogLevel__Microsoft=Warning
    exec dotnet watch --non-interactive --project apps/api/src run --no-launch-profile
  '';

  processes.web.after = [ "devenv:processes:api" ];
  processes.web.ready = {
    exec = ''
      ${pkgs.lib.getExe pkgs.curl} -qfs --noproxy '*' --cacert "$DEVENV_STATE/klasownia/tls/cert.pem" ${webOrigin}/ -o /dev/null
    '';
    period = 1;
  };
  processes.web.exec = ''
    set -eu
    lock=node_modules/.package-lock.json
    if [[ ! -x node_modules/.bin/vite || package-lock.json -nt $lock ||
          package.json -nt $lock || apps/web/package.json -nt $lock ]] ||
       ! npm ls --all --silent >/dev/null; then
      npm ci
    fi

    umask 077
    tls="$DEVENV_STATE/klasownia/tls"
    mkdir -p "$tls"
    openssl=${pkgs.lib.getExe pkgs.openssl}
    # Renew certificates for a different host, expiring soon or missing their key.
    if ! "$openssl" verify -CAfile "$tls/cert.pem" -verify_hostname localhost "$tls/cert.pem" >/dev/null 2>&1 ||
       ! "$openssl" x509 -in "$tls/cert.pem" -checkend 86400 -noout >/dev/null 2>&1 ||
       [[ $("$openssl" pkey -in "$tls/key.pem" -pubout 2>/dev/null) != "$("$openssl" x509 -in "$tls/cert.pem" -pubkey -noout)" ]]; then
      "$openssl" req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc \
        -days 90 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
        -keyout "$tls/key.pem" -out "$tls/cert.pem"
    fi
    export VITE_SYNC_API_ORIGIN=${webOrigin}
    exec node scripts/devenv-web.mjs "$tls" ${apiOrigin}
  '';
}
