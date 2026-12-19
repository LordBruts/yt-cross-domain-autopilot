#!/bin/sh
# Applies sql/schema.sql inside ONE transaction that is always rolled back, as a scratch
# role in a scratch schema, then asserts the shape. Nothing persists: not the role, not
# the schema, not a row.
#
#   sh v2/scripts/test-schema.sh
set -e
HERE=$(cd "$(dirname "$0")/.." && pwd)
{
  cat <<'SQL'
\set ON_ERROR_STOP 1
BEGIN;
CREATE ROLE yt_schema_test NOLOGIN;
CREATE SCHEMA yt_schema_test AUTHORIZATION yt_schema_test;
SET ROLE yt_schema_test;
SET search_path = yt_schema_test;
SQL
  cat "$HERE/sql/schema.sql"
  cat <<'SQL'
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_tables WHERE schemaname = 'yt_schema_test';
  IF n <> 9 THEN RAISE EXCEPTION 'expected 9 tables, found %', n; END IF;
  SELECT count(*) INTO n FROM pg_tables WHERE schemaname = 'yt_schema_test' AND tableowner <> 'yt_schema_test';
  IF n <> 0 THEN RAISE EXCEPTION '% tables not owned by the role', n; END IF;
  SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE s.nspname = 'yt_schema_test' AND c.relkind = 'S' AND pg_get_userbyid(c.relowner) <> 'yt_schema_test';
  IF n <> 0 THEN RAISE EXCEPTION '% sequences not owned by the role', n; END IF;
END $$;

-- duplicate DOI (any case) is absorbed: the second insert returns no row
INSERT INTO sources (source_key, kind, doi, citation) VALUES ('doi:10.1/abc', 'study', '10.1/ABC', 'A');
DO $$
DECLARE n int;
BEGIN
  WITH ins AS (INSERT INTO sources (source_key, kind, doi, citation) VALUES ('doi:10.1/abc-dup', 'study', '10.1/abc', 'B')
               ON CONFLICT DO NOTHING RETURNING id)
  SELECT count(*) INTO n FROM ins;
  IF n <> 0 THEN RAISE EXCEPTION 'duplicate DOI was inserted'; END IF;
END $$;

-- a status outside the list is refused
INSERT INTO videos (topic_key, title) VALUES ('ai-triage', 'AI triage');
INSERT INTO video_versions (video_id, version) SELECT id, 1 FROM videos;
DO $$
BEGIN
  BEGIN
    UPDATE video_versions SET status = 'published';
    RAISE EXCEPTION 'bad status accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO sources (source_key, kind, citation) VALUES ('x:1', 'blog', 'x');
    RAISE EXCEPTION 'bad source kind accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
SQL
  # The deployed "Upsert Sources" query, verbatim from research.workflow.json: every input row,
  # new or already stored, must come back with its id. 2 new rows + 1 duplicate of 'doi:10.1/abc'.
  node -e '
    const w = require(process.argv[1]);
    const q = w.nodes.find((n) => n.name === "Upsert Sources").parameters.query;
    const rows = [
      { source_key: "doi:10.9/new-a", kind: "study", doi: "10.9/new-a", citation: "New A" },
      { source_key: "news:new-b", kind: "news", url: "https://example.org/b", citation: "New B" },
      { source_key: "doi:10.1/abc-again", kind: "study", doi: "10.1/ABC", citation: "Old again" },
    ];
    const lit = "\x27" + JSON.stringify(rows).replace(/\x27/g, "\x27\x27") + "\x27";
    process.stdout.write(q.split("$1::json").join(lit + "::json").replace(/;\s*$/, " \\gset\n"));
  ' "$HERE/research.workflow.json"
  cat <<'SQL'
SELECT (SELECT count(*) FROM json_object_keys(:'ids'::json)) = 3 AND :new_count = 2 AS upsert_ok \gset
\if :upsert_ok
\else
  \echo 'Upsert Sources lost ids: ' :'ids' ' new_count=' :new_count
  SELECT 1/0;
\endif
\echo SCHEMA TESTS PASSED
ROLLBACK;
SQL
} | docker exec -i postgres-db psql -U postgres -d postgres -q -X
