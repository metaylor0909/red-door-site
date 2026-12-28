-- The Hub's private rental analyses (/api/hub/rental-analysis, Dec 2026).
--
-- One row per Indianapolis calendar day, counting the analyses the Hub has
-- run. RentEngine allows 40 a day across every form, so the Hub stops at 15
-- (src/lib/hub/daily-cap.ts) and the public form always has room.
--
-- The reports themselves go in rental_analyses with requested_by = 'hub'
-- (the column is from migration 0007). Those rows are not leads: they have
-- no owner name, phone or consent, and owner_email is an empty string only
-- because the column can't be null. Leave them out of anything that lists
-- or counts leads (WHERE requested_by <> 'hub').
CREATE TABLE IF NOT EXISTS hub_analysis_daily_calls (
  day TEXT PRIMARY KEY, -- e.g. "2026-12-28"
  call_count INTEGER NOT NULL DEFAULT 0
);
