/* ============================================================
   activity.js — administrative activity (audit) log.
   Every row stores the admin (actor_name), the record (entity_name,
   e.g. the facility name), the action, its type (add, edit,
   archive, restore, delete, other), and the date and time.
   ============================================================ */
const db = require('../models/db');

/** add | edit | archive | restore | delete | other, derived from the action code */
function actionTypeOf(action) {
  const a = String(action || '');
  if (/^(facility\.(create|import)|service\.assign|user\.(create|invite)|catalog\.create|gis\.layer_create)/.test(a)) return 'add';
  if (/\.archive$/.test(a)) return 'archive';
  if (/\.restore$/.test(a)) return 'restore';
  if (/^(facility\.(delete|image_delete)|service\.unassign|user\.delete|account\.deleted)$/.test(a)) return 'delete';
  if (/^(facility|catalog|user|settings|gis|service)\./.test(a)) return 'edit';
  return 'other';
}

/**
 * Records an action. `client` may be a transaction client so the log row
 * commits or rolls back together with the change it describes.
 * entityName defaults to the facility's current name for facility entries.
 */
async function log(req, { action, entityType = null, entityId = null, entityName = null, summary = null, details = null, actionType = null }, client = db) {
  const user = req && req.session && req.session.user;
  const ip = req ? (req.ip || '').replace(/^::ffff:/, '') : null;
  const actor = req && req.user ? req.user.fullName || req.user.email : null;
  await client.query(
    `INSERT INTO activity_logs (user_id, username, action, entity_type, entity_id, summary, details, ip_address, user_agent,
                                action_type, actor_name, entity_name)
     VALUES ($1, $2, $3, $4, $5::text, $6, $7, NULLIF($8, '')::inet, $9, $10,
             COALESCE($11, (SELECT full_name FROM user_display_names WHERE id = $1)),
             COALESCE($12, CASE WHEN $4 = 'facility' AND $5::text ~ '^[0-9]+$'
                                THEN (SELECT name FROM healthcare_facilities WHERE id = $5::text::int) END))`,
    [user ? user.id : null, user ? user.username : null, action, entityType,
      entityId === null ? null : String(entityId), summary, details ? JSON.stringify(details) : null,
      ip || '', req ? String(req.get('user-agent') || '').slice(0, 300) : null,
      actionType || actionTypeOf(action), actor ? String(actor).slice(0, 200) : null, entityName ? String(entityName).slice(0, 300) : null]
  );
}

module.exports = { log, actionTypeOf };
