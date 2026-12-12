#!/usr/bin/env bash
# A private Postgres for this project, in .pg/ on port 5544: scripts/db.sh start | stop
set -euo pipefail
cd "$(dirname "$0")/.."
pg_ctl=$(command -v pg_ctl || ls /usr/lib/postgresql/*/bin/pg_ctl /opt/homebrew/bin/pg_ctl 2>/dev/null | tail -1 || true)
[ -n "$pg_ctl" ] || { echo "Postgres 16 is not installed" >&2; exit 1; }
bin=$(dirname "$pg_ctl")
if [ "${1:-start}" = stop ]; then exec "$bin/pg_ctl" -D .pg stop -m fast; fi
[ -d .pg ] || "$bin/initdb" -D .pg -U claims --auth=trust >/dev/null
"$bin/pg_ctl" -D .pg status >/dev/null || "$bin/pg_ctl" -D .pg -w -l .pg/server.log \
  -o "-p 5544 -c listen_addresses=127.0.0.1 -c unix_socket_directories='$PWD/.pg' -c shared_buffers=32MB" start >/dev/null
"$bin/createdb" -h 127.0.0.1 -p 5544 -U claims claims 2>/dev/null || true
echo "postgres://claims@127.0.0.1:5544/claims"
