-- Idempotent schema; applied on every boot under an advisory lock.

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email));

-- One row per match. The "cur_*" columns are the live position, updated in the same
-- transaction as each ball insert; prediction locking reads them with FOR SHARE.
CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  team_a            TEXT NOT NULL,
  team_b            TEXT NOT NULL,
  squads            JSONB NOT NULL,
  overs_per_innings INT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'complete')),
  edition           INT NOT NULL DEFAULT 1,      -- the demo match loops: each loop is a new edition
  edition_start_seq BIGINT NOT NULL DEFAULT 1,
  last_seq          BIGINT NOT NULL DEFAULT 0,
  cur_innings       INT NOT NULL DEFAULT 1,
  cur_over          INT NOT NULL DEFAULT -1,     -- 0-based over of the last ball, -1 = not started
  over_done         BOOLEAN NOT NULL DEFAULT TRUE,
  innings_done      BOOLEAN NOT NULL DEFAULT FALSE,
  result            TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every delivery, sequenced per match. seq is monotonic across editions and never reused,
-- so "give me everything after seq N" is always a simple range scan.
CREATE TABLE IF NOT EXISTS balls (
  match_id          TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq               BIGINT NOT NULL,
  edition           INT NOT NULL,
  innings           INT NOT NULL,
  over_no           INT NOT NULL,
  data              JSONB NOT NULL,
  commentary        TEXT,
  commentary_source TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_edition_idx ON balls (match_id, edition, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition    INT NOT NULL,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings    INT NOT NULL,
  over_no    INT NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scored_at  TIMESTAMPTZ,
  UNIQUE (match_id, edition, user_id, innings, over_no)   -- one prediction per fan per over
);
CREATE INDEX IF NOT EXISTS predictions_over_idx ON predictions (match_id, edition, innings, over_no);
CREATE INDEX IF NOT EXISTS predictions_user_idx ON predictions (match_id, user_id);

CREATE TABLE IF NOT EXISTS over_results (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition    INT NOT NULL,
  innings    INT NOT NULL,
  over_no    INT NOT NULL,
  runs       INT NOT NULL,
  bucket     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, edition, innings, over_no)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match_idx ON chat_messages (match_id, id DESC);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  edition    INT NOT NULL,
  innings    INT NOT NULL,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, edition, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint     TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id      BIGINT REFERENCES users(id) ON DELETE SET NULL,
  subscription JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_match_idx ON push_subscriptions (match_id);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
