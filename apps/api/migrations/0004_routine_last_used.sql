-- 0004 Routines (#34): when a Routine was last used (saved for the first time or added to a day). The Routines list puts
-- the newest first. Synced like every other column, so the order is the same on every device.
ALTER TABLE routines ADD COLUMN IF NOT EXISTS last_used_at text;
