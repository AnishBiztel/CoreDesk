-- CoreDesk: team default accent colour (Settings -> Appearance).
-- Run once in the Supabase SQL Editor. Safe to run again.
-- Each person's own colour is saved on their account and needs nothing here;
-- this column only holds the default an admin picks for the whole team.
-- Values: a preset id (blue, ocean, violet, rose, amber, green, graphite) or a hex like #0F766E.

alter table workspace_settings add column if not exists accent text;

alter table workspace_settings drop constraint if exists workspace_settings_accent_check;
alter table workspace_settings add constraint workspace_settings_accent_check
  check (accent is null or accent in ('blue', 'ocean', 'violet', 'rose', 'amber', 'green', 'graphite') or accent ~ '^#[0-9A-Fa-f]{6}$');

-- Reading is already allowed for signed-in users, and updating for admins only,
-- by the existing workspace_settings policies in supabase-setup.sql.
