-- 010_activity_log_columns.sql
-- The activity log stores, for every administrative action: who (actor_name, kept even if the account is
-- deleted later), what (entity_name, e.g. the facility name, kept after a permanent deletion), and the
-- action type used for filtering (add, edit, archive, restore, delete, other). Existing rows are backfilled.

ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS action_type text;
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS actor_name text;
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS entity_name text;

UPDATE activity_logs SET action_type = CASE
    WHEN action IN ('facility.create', 'facility.import', 'service.assign', 'user.create', 'user.invite') OR action LIKE 'catalog.create%' THEN 'add'
    WHEN action = 'facility.archive' OR action LIKE '%.archive' THEN 'archive'
    WHEN action = 'facility.restore' OR action LIKE '%.restore' THEN 'restore'
    WHEN action IN ('facility.delete', 'facility.image_delete', 'service.unassign', 'user.delete', 'account.deleted') THEN 'delete'
    WHEN action LIKE 'facility.%' OR action LIKE 'catalog.%' OR action LIKE 'user.%' OR action LIKE 'settings.%' OR action LIKE 'gis.%' THEN 'edit'
    ELSE 'other' END
 WHERE action_type IS NULL;

UPDATE activity_logs l SET actor_name = u.full_name
  FROM user_display_names u WHERE u.id = l.user_id AND l.actor_name IS NULL;

UPDATE activity_logs l SET entity_name = f.name
  FROM healthcare_facilities f
 WHERE l.entity_type = 'facility' AND l.entity_id ~ '^[0-9]+$' AND f.id = l.entity_id::int AND l.entity_name IS NULL;

ALTER TABLE activity_logs ADD CONSTRAINT activity_logs_action_type_check
  CHECK (action_type IN ('add', 'edit', 'archive', 'restore', 'delete', 'other'));
ALTER TABLE activity_logs ADD CONSTRAINT activity_logs_actor_name_check CHECK (char_length(actor_name) <= 200);
ALTER TABLE activity_logs ADD CONSTRAINT activity_logs_entity_name_check CHECK (char_length(entity_name) <= 300);
CREATE INDEX IF NOT EXISTS activity_logs_action_type_idx ON activity_logs (action_type, created_at DESC);
