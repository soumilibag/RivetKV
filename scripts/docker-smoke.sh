#!/usr/bin/env bash
set -euo pipefail
export COMPOSE_PROJECT_NAME="rivetkv_test_$$"
export RIVETKV_PORT="${RIVETKV_TEST_PORT:-18967}"
trap 'docker compose down -v' EXIT
docker compose up --build -d --wait --wait-timeout 60
docker compose exec -T db /rivetctl PUT demo persisted
docker compose restart db
docker compose up -d --wait --wait-timeout 60
test "$(docker compose exec -T db /rivetctl GET demo)" = persisted
echo 'Docker restart smoke passed'
