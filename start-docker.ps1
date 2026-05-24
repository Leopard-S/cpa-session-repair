$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$envFile = if (Test-Path ".env.local") { ".env.local" } else { ".env" }
docker compose --env-file $envFile up -d --build
