#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
ENV_FILE=".env"
if [ -f ".env.local" ]; then
  ENV_FILE=".env.local"
fi
docker compose --env-file "$ENV_FILE" up -d --build
