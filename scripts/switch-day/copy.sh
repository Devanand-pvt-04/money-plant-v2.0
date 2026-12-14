#!/usr/bin/env bash
# Switch day: copies v1's sign-in accounts and public tables into a v2
# database, then checks the two match. Usage: copy.sh <v1 url> <v2 url>
#
# Logs show only table names, counts and fingerprints. The dump holds real
# data, so it lives in a private temp folder and is deleted at the end, and
# psql's DETAIL/CONTEXT lines (which can quote row values) are dropped.
set -euo pipefail

V1_URL="$1"
V2_URL="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
chmod 700 "$WORK"
trap 'rm -rf "$WORK"' EXIT

# psql that never prints row values from error messages.
quiet_psql() {
  psql -X -q -v ON_ERROR_STOP=1 "$@" 2> >(grep -vE '^(DETAIL|CONTEXT|LINE [0-9]+|HINT):|^ +\^?$' >&2)
}

# 1. Which public tables to copy: all of v2's, minus queues and logs, and
#    each must exist in v1.
tables="$(quiet_psql "$V2_URL" -At -f "$HERE/tables.sql")"
for t in ${tables//,/ }; do
  exists="$(quiet_psql "$V1_URL" -At -c "select to_regclass('public.$t') is not null")"
  if [ "$exists" != "t" ]; then
    echo "::error::v1 has no table public.$t, so the databases don't match. Nothing was copied."
    exit 1
  fi
done
echo "Copying auth.users, auth.identities and $(echo "$tables" | tr ',' '\n' | wc -l) public tables: $tables"

# 2. Dump v1: data only.
args=(--data-only --no-owner --no-privileges --no-comments -t auth.users -t auth.identities)
for t in ${tables//,/ }; do args+=(-t "public.$t"); done
# pg_dump warns that accounts and budget_carries point at themselves; loading
# with triggers off (below) is exactly what it suggests, so those lines are dropped.
pg_dump "$V1_URL" "${args[@]}" -f "$WORK/v1.sql" 2> >(grep -vE '^(DETAIL|CONTEXT):|circular foreign-key|^pg_dump: (detail|hint):' >&2)
echo "Dumped v1 ($(du -h "$WORK/v1.sql" | cut -f1))."

# 3. Load into v2 in one transaction: clear what's there, then load with
#    triggers off (session_replication_role = replica), so sign-up triggers
#    and AI limits don't fire for copied rows. Any error rolls it all back.
{
  echo "-- Clear v2: the copied tables first, then the sign-in accounts (cascading to the rest)."
  echo "truncate $(echo "$tables" | sed 's/[^,]*/public.&/g') cascade;"
  echo "delete from auth.users;"
  echo "set local session_replication_role = replica;"
  echo "\\i $WORK/v1.sql"
} > "$WORK/load.sql"
quiet_psql "$V2_URL" --single-transaction -f "$WORK/load.sql" > /dev/null
echo "Loaded into v2."

# 4. Check: the same report from both sides.
quiet_psql "$V1_URL" -v tables="$tables" -f "$HERE/check.sql" > "$WORK/v1.check"
quiet_psql "$V2_URL" -v tables="$tables" -f "$HERE/check.sql" > "$WORK/v2.check"
echo "v2 report:"
cat "$WORK/v2.check"
if diff -u "$WORK/v1.check" "$WORK/v2.check"; then
  echo "Check passed: v2 matches v1 in every table, balance and count."
  {
    echo "## Switch day copy"
    echo
    echo "Check passed: v2 matches v1."
    echo
    echo '```'
    cat "$WORK/v2.check"
    echo '```'
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
else
  echo "::error::v2 doesn't match v1 (differences above: counts and fingerprints only)."
  exit 1
fi
