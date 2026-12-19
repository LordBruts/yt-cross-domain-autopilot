#!/bin/sh
# Creates role + database `yt_autopilot` on postgres-db and applies sql/schema.sql AS that
# role, so every table and sequence is owned by it (repo CLAUDE.md trap).
#
# The password travels only as an environment variable: `docker exec -e YT_PG_PASSWORD`
# forwards it by name (the value is never on a command line), and psql reads it with
# \getenv. Nothing echoes it. Idempotent: an existing role or database is left alone.
#
#   YT_PG_PASSWORD=... sh v2/scripts/create-database.sh
set -e
: "${YT_PG_PASSWORD:?set YT_PG_PASSWORD}"
HERE=$(cd "$(dirname "$0")/.." && pwd)
export YT_PG_PASSWORD

docker exec -i -e YT_PG_PASSWORD postgres-db psql -U postgres -d postgres -q -X -v ON_ERROR_STOP=1 <<'SQL'
\getenv pw YT_PG_PASSWORD
SELECT format('CREATE ROLE yt_autopilot LOGIN PASSWORD %L', :'pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yt_autopilot') \gexec
SELECT 'CREATE DATABASE yt_autopilot OWNER yt_autopilot'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'yt_autopilot') \gexec
SQL

docker exec -i postgres-db psql -U postgres -d yt_autopilot -q -X -v ON_ERROR_STOP=1 \
  -c "SET ROLE yt_autopilot;" -f - < "$HERE/sql/schema.sql"

docker exec postgres-db psql -U postgres -d yt_autopilot -tA -X -c \
  "SELECT count(*) || ' tables, ' || count(*) FILTER (WHERE tableowner = 'yt_autopilot') || ' owned by yt_autopilot'
     FROM pg_tables WHERE schemaname = 'public'"
