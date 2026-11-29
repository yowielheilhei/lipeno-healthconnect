/* ============================================================
   constants.js — fixed vocabularies (mirror the database CHECKs)
   ============================================================ */
const AVAILABILITY = [
  { code: 'offered',                 label: 'Offered',                 public: true },
  { code: 'scheduled',               label: 'Scheduled Service',       public: true },
  { code: 'temporarily_unavailable', label: 'Temporarily Unavailable', public: true },
  { code: 'referral_only',           label: 'Referral Only',           public: true },
  { code: 'not_offered',             label: 'Not Offered',             public: false },
  { code: 'pending_verification',    label: 'Pending Verification',    public: false }
];
const AVAILABILITY_CODES = AVAILABILITY.map(a => a.code);
/** statuses shown on the public site (only for service assignments whose verification_status is 'verified') */
const PUBLIC_AVAILABILITY = AVAILABILITY.filter(a => a.public).map(a => a.code);

const VERIFICATION = [
  { code: 'pending_verification', label: 'Pending Verification' },
  { code: 'verified',             label: 'Verified' },
  { code: 'requires_correction',  label: 'Requires Correction' }
];
const VERIFICATION_CODES = VERIFICATION.map(v => v.code);

const OPERATIONAL = [
  { code: 'operational',        label: 'Operational' },
  { code: 'temporarily_closed', label: 'Temporarily Closed' },
  { code: 'permanently_closed', label: 'Permanently Closed' },
  { code: 'unknown',            label: 'Status Not Confirmed' }
];
const OPERATIONAL_CODES = OPERATIONAL.map(o => o.code);

const PUBLICATION = [
  { code: 'draft',                label: 'Draft' },
  { code: 'pending_verification', label: 'Pending Verification' },
  { code: 'verified',             label: 'Verified' },
  { code: 'published',            label: 'Published' },
  { code: 'unpublished',          label: 'Unpublished' },
  { code: 'requires_update',      label: 'Requires Update' },
  { code: 'archived',             label: 'Archived' }
];
const PUBLICATION_CODES = PUBLICATION.map(w => w.code);

const COORDINATE_SOURCES = [
  { code: 'manual_entry',     label: 'Manual coordinate entry' },
  { code: 'map_selection',    label: 'Selected on the map' },
  { code: 'geocoding',        label: 'Address search (geocoding)' },
  { code: 'gps_capture',      label: 'Device GPS capture' },
  { code: 'pasted',           label: 'Pasted from a mapping platform' },
  { code: 'openstreetmap',    label: 'OpenStreetMap import' },
  { code: 'csv_import',       label: 'CSV import' },
  { code: 'geojson_import',   label: 'GeoJSON import' },
  { code: 'field_validation', label: 'Field validation' },
  { code: 'official_record',  label: 'Official record' }
];
const COORDINATE_SOURCE_CODES = COORDINATE_SOURCES.map(c => c.code);

const CONTACT_TYPES = [
  { code: 'landline',     label: 'Telephone' },
  { code: 'mobile',       label: 'Mobile' },
  { code: 'hotline',      label: 'Hotline' },
  { code: 'fax',          label: 'Fax' },
  { code: 'email',        label: 'Email' },
  { code: 'website',      label: 'Website' },
  { code: 'facebook',     label: 'Facebook page' },
  { code: 'other_social', label: 'Other social media' }
];
const CONTACT_CODES = CONTACT_TYPES.map(c => c.code);

const SOURCE_TYPES = ['government', 'health_office', 'doh', 'nhfr', 'philhealth', 'official_website',
  'official_social_media', 'openstreetmap', 'mapping_platform', 'direct_coordination', 'field_validation',
  'project_beneficiary', 'other'];

const ROLES = { SUPER: 'super_admin', HEALTHCARE: 'healthcare_admin', REGISTERED: 'registered_user' };
const ADMIN_ROLES = [ROLES.SUPER, ROLES.HEALTHCARE];

const ACCOUNT_STATUSES = ['pending_verification', 'active', 'suspended', 'invited'];

const POLICY_VERSION = '2026-11-27';

module.exports = {
  AVAILABILITY, AVAILABILITY_CODES, PUBLIC_AVAILABILITY, VERIFICATION, VERIFICATION_CODES,
  OPERATIONAL, OPERATIONAL_CODES, PUBLICATION, PUBLICATION_CODES, COORDINATE_SOURCES, COORDINATE_SOURCE_CODES,
  CONTACT_TYPES, CONTACT_CODES, SOURCE_TYPES, ROLES, ADMIN_ROLES, ACCOUNT_STATUSES, POLICY_VERSION
};
