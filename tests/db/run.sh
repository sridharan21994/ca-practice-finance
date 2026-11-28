#!/usr/bin/env bash
# Applies all migrations to a fresh database on a local Postgres and runs the flow test.
# Usage: PGHOST=/tmp/pg PGPORT=5499 PGUSER=postgres tests/db/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=ca_finance_test
psql -q -c "drop database if exists $DB" -c "create database $DB" >/dev/null
for f in tests/db/supabase_stub.sql supabase/migrations/*.sql tests/db/flow_test.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"
done
