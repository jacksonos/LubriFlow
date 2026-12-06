#!/usr/bin/env bash
# Runs once, on first initialization of the data volume (dev/test only).
# Creates the migrator and app roles and the dev and test databases.
set -euo pipefail

psql_su() { psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" "$@"; }

migrator_pw="${POSTGRES_MIGRATOR_PASSWORD:-lubriflow_migrator}"
app_pw="${POSTGRES_APP_PASSWORD:-lubriflow_app}"

psql_su --dbname postgres \
  -v migrator_pw="$migrator_pw" -v app_pw="$app_pw" <<'SQL'
CREATE ROLE lubriflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'migrator_pw';
CREATE ROLE lubriflow_app      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';
CREATE DATABASE lubriflow      OWNER lubriflow_migrator;
CREATE DATABASE lubriflow_test OWNER lubriflow_migrator;
SQL

for db in lubriflow lubriflow_test; do
  psql_su --dbname "$db" <<'SQL'
-- Own the public schema and keep it closed to everyone else.
ALTER SCHEMA public OWNER TO lubriflow_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO lubriflow_app', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO lubriflow_app;  -- USAGE only, no CREATE

ALTER DEFAULT PRIVILEGES FOR ROLE lubriflow_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lubriflow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE lubriflow_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO lubriflow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE lubriflow_migrator IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO lubriflow_app;
SQL
done
