/* ============================================================
   errors.js — 404 + central error handler (JSON for /api)
   ============================================================ */
const { HttpError } = require('../services/validate');

function notFound(req, res, next) {
  next(new HttpError(404, 'Not found.'));
}

// Maps PostgreSQL constraint violations to friendly 400/409 messages.
const CONSTRAINT_MESSAGES = {
  facility_publish_rules: 'Only records with a verified location, an ownership type, a verification date, and a confirmed operational status can be published.',
  facility_coordinates_required: 'This facility needs coordinates before it can leave draft status.',
  facility_duplicate: null, // the trigger message names the conflicting facility
  facility_location_lipa_envelope: 'The coordinates are outside the Lipa City area.',
  facility_location_pair: 'Provide both latitude and longitude, or neither.',
  facility_location_verified_has_coords: 'A location cannot be verified without coordinates.',
  additional_category_not_primary: 'An additional category cannot be the same as the primary category.',
  facility_osm_unique: 'This OpenStreetMap element is already linked to another facility.',
  facility_services_facility_service_uq: 'This service is already assigned to the facility.',
  facility_services_verified_needs_status: 'A service cannot be verified while its availability is "Pending verification".',
  users_username_lower_uq: 'That username is already taken.',
  users_email_lower_uq: 'That email address is already used by another account.',
  users_active_requires_verified_email: 'An account can only be active after its email address is verified.',
  admin_access_requests_one_pending: 'There is already a pending request for this account.'
};

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Unexpected error.';

  if (err.code === '23505' || err.code === '23514' || err.code === '23503' || err.code === '23502' || err.code === '22P02') {
    status = err.code === '23505' ? 409 : 400;
    const known = Object.prototype.hasOwnProperty.call(CONSTRAINT_MESSAGES, err.constraint);
    message = (known && (CONSTRAINT_MESSAGES[err.constraint] || err.message))
      || (err.code === '23505' ? 'A record with the same unique value already exists.'
        : err.code === '23503' ? 'This record is linked to other records and cannot be changed this way.'
          : 'Some values are invalid.');
  }
  if (err.code === 'LIMIT_FILE_SIZE') { status = 400; message = 'The file is too large.'; }
  if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large.'; }
  if (err.type === 'entity.parse.failed') { status = 400; message = 'Malformed JSON body.'; }

  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, err);
    message = 'Something went wrong on the server. Please try again.';
  }
  if (req.originalUrl.startsWith('/api/') || req.accepts(['json', 'html']) === 'json') {
    return res.status(status).json({ error: message, details: err.details });
  }
  res.status(status).type('text').send(message);
}

module.exports = { notFound, errorHandler, HttpError };
