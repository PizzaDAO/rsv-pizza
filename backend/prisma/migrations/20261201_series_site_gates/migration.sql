-- wl-multi-domain PR 17a: per-series site gate password (bcrypt hash) for the shared brands project.
-- Separate table (not an event_series column) so the hash can never ride along in full-row
-- event_series reads (admin GET, audit snapshots). Backend-only: RLS on, nothing granted to
-- anon/authenticated. Additive and idempotent.
CREATE TABLE IF NOT EXISTS "series_site_gates" (
  "series_id"     UUID NOT NULL,
  "password_hash" TEXT,
  "version"       INTEGER NOT NULL DEFAULT 1,
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_by"    TEXT,
  CONSTRAINT "series_site_gates_pkey" PRIMARY KEY ("series_id"),
  CONSTRAINT "series_site_gates_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "event_series"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "series_site_gates" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "series_site_gates" FROM anon;
REVOKE ALL ON "series_site_gates" FROM authenticated;
