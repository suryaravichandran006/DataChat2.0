#!/bin/bash
set -euo pipefail
: "${DATABASE_URL:?provide libpq URL}"
umask 077
backup=$(mktemp)
name=dc_restore_$$
trap 'rm -f "$backup"' EXIT
pg_dump -Fc --no-owner -f "$backup" "$DATABASE_URL"
createdb --maintenance-db="$DATABASE_URL" "$name"
trap 'dropdb --maintenance-db="$DATABASE_URL" "$name"; rm -f "$backup"' EXIT
target="${DATABASE_URL%/*}/$name"
pg_restore --no-owner --exit-on-error -d "$target" "$backup"
for t in organizations members sessions invitations audit request_windows sources chats executions observations;do
  a=$(psql "$DATABASE_URL" -Atc "select count(*) from $t")
  b=$(psql "$target" -Atc "select count(*) from $t")
  test "$a" = "$b"
  echo "$t: $b"
done
