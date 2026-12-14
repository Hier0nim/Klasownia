#!/bin/sh
set -eu

dotnet tool restore
dotnet restore
dotnet build --no-restore -warnaserror
dotnet format --verify-no-changes --severity warn --no-restore
dotnet test --no-build
