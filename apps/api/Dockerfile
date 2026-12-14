FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props ./
COPY apps/api/src/Klasownia.Api.csproj apps/api/src/
RUN dotnet restore apps/api/src/Klasownia.Api.csproj
COPY apps/api/src/ apps/api/src/
RUN dotnet publish apps/api/src/Klasownia.Api.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out/ ./
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Klasownia.Api.dll"]
