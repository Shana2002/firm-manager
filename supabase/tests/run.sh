#!/usr/bin/env bash
# Run the pgTAP suite inside the local Supabase Postgres container.
#
# The Supabase CLI's `test db` command can fail to reach a custom db port from
# its pg_prove helper container on Windows. This runner uses the database
# container directly and fails the shell if any pgTAP assertion fails.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_firmmanger}"

if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Container $CONTAINER not found. Run: pnpm dlx supabase start" >&2
  exit 1
fi

if [ "$#" -gt 0 ]; then
  TEST_FILES=("$@")
else
  TEST_FILES=("$SCRIPT_DIR"/*.sql)
fi

for TEST_FILE in "${TEST_FILES[@]}"; do
  echo "Running $TEST_FILE"

  output="$(
    docker exec -i "$CONTAINER" \
      psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f - \
      < "$TEST_FILE"
  )"

  printf '%s\n' "$output"

  if printf '%s\n' "$output" | grep -Eq 'not ok [0-9]+|Looks like you failed'; then
    echo "pgTAP suite failed: $TEST_FILE" >&2
    exit 1
  fi
done

echo "pgTAP suites passed."
