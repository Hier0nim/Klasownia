{
  pkgs,
  ...
}:

{
  # Node 24 LTS includes npm. Install dependencies with npm; devenv does not
  # run npm install on shell entry.
  packages = [
    pkgs.nodejs_24
    pkgs.dotnet-sdk_10
  ];
}
