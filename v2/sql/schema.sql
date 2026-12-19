-- YT Autopilot (GymRamp style) — database schema
--
-- Modelled on workflows/gymramp-course-factory-hyperframe/sql/schema.sql and
-- video-schema.sql, renamed from courses to videos. Plain PostgreSQL, no extensions.
-- Idempotent: every statement is IF NOT EXISTS, so re-running is safe.
--
-- Apply as the owning role, so every table AND sequence belongs to it (repo CLAUDE.md:
-- a table created as postgres is unusable by an n8n credential that connects as another
-- role, and RETURNING id fails until the sequence is owned too):
--   docker exec -i postgres-db psql -U postgres -d yt_autopilot -c "SET ROLE yt_autopilot;" -f - < schema.sql

-- ------------------------------------------------------------------ sources ---
-- Every study and news item the pipeline has used. The unique keys are the
-- "don't reprocess" mechanism: a conflicting insert returns no row.
CREATE TABLE IF NOT EXISTS sources (
  id             bigserial PRIMARY KEY,
  source_key     text NOT NULL UNIQUE,          -- doi:..., pmid:..., url:... (first stable id wins)
  kind           text NOT NULL CHECK (kind IN ('study', 'news')),
  doi            text,
  pmid           text,
  pmcid          text,
  url            text,
  citation       text NOT NULL,
  year           int,
  design         text,                          -- systematic_review | rct | observational | review | news ...
  payload        jsonb NOT NULL DEFAULT '{}',   -- abstract / key_findings, outlet, authors
  first_seen_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sources_doi_uq  ON sources (lower(doi)) WHERE doi IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sources_pmid_uq ON sources (pmid)       WHERE pmid IS NOT NULL;

-- ------------------------------------------------------------------- videos ---
CREATE TABLE IF NOT EXISTS videos (
  id          bigserial PRIMARY KEY,
  topic_key   text NOT NULL UNIQUE,             -- kebab-case; the 12-week repeat guard reads this
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_versions (
  id           bigserial PRIMARY KEY,
  video_id     bigint NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  version      int NOT NULL,
  status       text NOT NULL DEFAULT 'researching' CHECK (status IN (
                 'researching', 'not_produced', 'gate_blocked', 'rendering', 'in_review',
                 'approved', 'changes_requested', 'expired', 'uploaded', 'failed')),
  script       jsonb,                           -- the writer's output as approved by the gate
  gate_report  jsonb,
  failure      jsonb,                           -- {node, message} when status = failed
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (video_id, version)
);

-- Which sources a version used, and under which marker ([E01], [N03]).
CREATE TABLE IF NOT EXISTS video_sources (
  version_id  bigint NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  source_id   bigint NOT NULL REFERENCES sources(id),
  marker      text NOT NULL,
  relevant    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (version_id, source_id)
);

-- Every narrated sentence, traceable to its sources.
CREATE TABLE IF NOT EXISTS claims (
  id          bigserial PRIMARY KEY,
  version_id  bigint NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  section_no  int,
  text        text NOT NULL,
  markers     text[] NOT NULL DEFAULT '{}',
  status      text NOT NULL CHECK (status IN ('cited', 'uncited', 'blocked'))
);

-- --------------------------------------------------------------- production ---
CREATE TABLE IF NOT EXISTS video_renders (
  id              bigserial PRIMARY KEY,
  version_id      bigint NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  attempt         int NOT NULL,
  job_id          text NOT NULL,
  status          text NOT NULL,                -- done | qa_failed | failed
  qa              jsonb,
  tts_provider    text,
  tts_characters  int,
  render_seconds  numeric,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, attempt)
);

CREATE TABLE IF NOT EXISTS assets (
  id          bigserial PRIMARY KEY,
  version_id  bigint NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  kind        text NOT NULL,                    -- mp4 | preview | thumbnail | storyboard | qa
  filename    text NOT NULL,
  url         text NOT NULL,
  bytes       bigint,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reviews (
  id          bigserial PRIMARY KEY,
  version_id  bigint NOT NULL REFERENCES video_versions(id) ON DELETE CASCADE,
  decision    text NOT NULL,                    -- approve | changes | regenerate | expired
  comments    text,
  decided_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS uploads (
  id           bigserial PRIMARY KEY,
  version_id   bigint NOT NULL UNIQUE REFERENCES video_versions(id) ON DELETE CASCADE,
  youtube_id   text NOT NULL,                   -- the YouTube node's uploadId
  privacy      text NOT NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now()
);
