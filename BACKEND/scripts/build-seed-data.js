#!/usr/bin/env node
/* ============================================================
   build-seed-data.js
   Turns the raw research inputs into seed files + map layers:

     research/osm/raw/*.overpass.json          (OpenStreetMap, ODbL)
     research/psgc-lipa-barangays.json (PSA PSGC barangay list)
     research/initial-facility-list.json (project brief list)
        â†“
     geo/lipa-boundary.geojson
     geo/lipa-barangays.geojson
     seeds/barangays.seed.json
     seeds/facilities.seed.json

   Nothing here invents data: coordinates come only from OSM,
   facilities without an OSM match stay unlocated, and every
   facility is imported as "pending_verification".
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { assembleRelation, centroid, pointInGeometry } = require('../services/geo');

const ROOT = require('../paths').DATABASE_DIR;   // all inputs and outputs live in DATABASE/
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const write = (p, data) => {
  fs.mkdirSync(path.dirname(path.join(ROOT, p)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, p), JSON.stringify(data, null, 1) + '\n');
  console.log('wrote', p);
};

const OSM_ATTRIBUTION = 'Â© OpenStreetMap contributors (ODbL 1.0)';
const OSM_SOURCE = 'OpenStreetMap contributors';
const LIST_SOURCE = 'Project initial research list';
const RETRIEVED = '2026-11-27';

const rawBoundary = read('research/osm/raw/lipa-boundary.overpass.json');
const rawBarangays = read('research/osm/raw/lipa-barangays.overpass.json');
const rawHealth = read('research/osm/raw/lipa-healthcare.overpass.json');
const psgc = read('research/psgc-lipa-barangays.json');
const list = read('research/initial-facility-list.json');

/* ---------------- 1. City boundary ---------------- */
const cityRel = rawBoundary.elements.find(e => e.type === 'relation');
const cityGeom = assembleRelation(cityRel.members, 5);
write('geo/lipa-boundary.geojson', {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {
      name: 'Lipa City', province: 'Batangas', psgc_code: '0401014000',
      osm_relation_id: cityRel.id, source: OSM_ATTRIBUTION, retrieved_on: RETRIEVED
    },
    geometry: cityGeom
  }]
});

/* ---------------- 2. Barangays ---------------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[Ì€-Í¯]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

const osmBrgy = rawBarangays.elements.filter(e => e.type === 'relation').map(rel => ({
  osm_relation_id: rel.id,
  name: rel.tags.name,
  ref: rel.tags.ref || rel.tags['ref:psgc'] || null,
  geometry: assembleRelation(rel.members, 5)
}));

const barangays = psgc.barangays.map(b => {
  const match = osmBrgy.find(o => o.ref === b.psgc_code) || osmBrgy.find(o => norm(o.name) === norm(b.name));
  const c = match && match.geometry ? centroid(match.geometry) : null;
  return {
    psgc_code: b.psgc_code,
    name: b.name,
    osm_relation_id: match ? match.osm_relation_id : null,
    centroid_lat: c ? Number(c[0].toFixed(6)) : null,
    centroid_lng: c ? Number(c[1].toFixed(6)) : null,
    has_boundary: !!(match && match.geometry),
    _geometry: match ? match.geometry : null
  };
});
const unmatchedOsm = osmBrgy.filter(o => !barangays.some(b => b.osm_relation_id === o.osm_relation_id));
if (unmatchedOsm.length) console.warn('OSM barangays without PSGC match:', unmatchedOsm.map(o => o.name));

write('geo/lipa-barangays.geojson', {
  type: 'FeatureCollection',
  metadata: {
    source: OSM_ATTRIBUTION, retrieved_on: RETRIEVED,
    note: `Boundaries are available for ${barangays.filter(b => b.has_boundary).length} of ${barangays.length} barangays in OpenStreetMap.`
  },
  features: barangays.filter(b => b._geometry).map(b => ({
    type: 'Feature',
    properties: { name: b.name, psgc_code: b.psgc_code, osm_relation_id: b.osm_relation_id },
    geometry: b._geometry
  }))
});
write('seeds/barangays.seed.json', {
  source: psgc.source, source_url: psgc.source_url, retrieved_on: psgc.retrieved_on,
  barangays: barangays.map(({ _geometry, has_boundary, ...rest }) => rest)
});

const barangayAt = (lat, lng) => barangays.find(b => b._geometry && pointInGeometry(lng, lat, b._geometry)) || null;

/* ---------------- 3. Facilities ---------------- */
const osmIndex = new Map(rawHealth.elements.map(e => [`${e.type}/${e.id}`, e]));
const posOf = e => ({ lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon });

const DAY = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
const ORDER = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
/** Parses simple OSM opening_hours ("Mo-Sa 08:00-17:00; Su 08:00-12:00", "24/7"). Returns null if unsure. */
function parseOpeningHours(value) {
  if (!value) return null;
  const v = value.trim();
  if (v === '24/7') return { is24: true, rows: [] };
  const rows = [];
  for (const seg of v.split(';').map(s => s.trim()).filter(Boolean)) {
    const m = seg.match(/^([A-Za-z,\- ]+?)\s+((?:\d{2}:\d{2}-\d{2}:\d{2})(?:\s*,\s*\d{2}:\d{2}-\d{2}:\d{2})*)$/);
    if (!m) return null;
    const days = new Set();
    for (const part of m[1].split(',').map(s => s.trim())) {
      const r = part.split('-');
      if (r.length === 1 && DAY[r[0]] !== undefined) days.add(r[0]);
      else if (r.length === 2 && DAY[r[0]] !== undefined && DAY[r[1]] !== undefined) {
        let i = ORDER.indexOf(r[0]);
        for (let guard = 0; guard < 7; guard++) { days.add(ORDER[i]); if (ORDER[i] === r[1]) break; i = (i + 1) % 7; }
      } else return null;
    }
    for (const range of m[2].split(',').map(s => s.trim())) {
      const [opens, closes] = range.split('-');
      if (closes === '24:00') { for (const d of days) rows.push({ day: DAY[d], opens, closes: '23:59' }); continue; }
      for (const d of days) rows.push({ day: DAY[d], opens, closes });
    }
  }
  return { is24: false, rows };
}

function contactsFrom(tags) {
  const out = [];
  const phones = [tags.phone, tags['contact:phone'], tags['contact:mobile']].filter(Boolean).join(';');
  for (const p of phones.split(';').map(s => s.trim()).filter(Boolean)) {
    const digits = p.replace(/[^\d+]/g, '');
    const mobile = /^(\+?63)?0?9\d{9}$/.test(digits) || /^\+639/.test(digits);
    if (!out.some(c => c.value === p)) out.push({ type: mobile ? 'mobile' : 'landline', value: p });
  }
  const site = tags.website || tags['contact:website'];
  if (site && /^https?:\/\//i.test(site)) out.push({ type: 'website', value: site });
  const email = tags.email || tags['contact:email'];
  if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) out.push({ type: 'email', value: email });
  const fb = tags['contact:facebook'];
  if (fb) {
    if (/^https?:\/\//i.test(fb)) out.push({ type: 'facebook', value: fb });
    else if (/^@?[A-Za-z][A-Za-z0-9.]{2,49}$/.test(fb)) out.push({ type: 'facebook', value: 'https://www.facebook.com/' + fb.replace(/^@/, '') });
  }
  return out.map((c, i) => ({ ...c, is_primary: i === 0 || undefined, source: OSM_SOURCE }));
}

/** OSM healthcare:speciality â†’ service codes (only where the meaning is unambiguous) */
const SPECIALITY = {
  dialysis: 'hemodialysis', nephrology: 'hemodialysis', emergency: 'emergency_room', vaccination: 'vaccination',
  cardiology: 'cardiology', dermatology: 'dermatology', otolaryngology: 'ent', ophthalmology: 'ophthalmology',
  immunization: 'immunization', family_planning: 'family_planning', prenatal_care: 'prenatal_care',
  antenatal_care: 'prenatal_care', wellness_education: 'health_education', blood_check: 'other_laboratory',
  consultation: 'general_consultation', radiology: null, maternity: 'obgyn', gynaecology: 'obgyn',
  physiotherapy: 'physical_therapy', psychiatry: 'mental_health', counseling: null
};
const CLINICAL = new Set(['hospital', 'medical_clinic', 'health_center', 'barangay_health_station']);
/** Services implied by the category name itself (still pending verification) */
const CATEGORY_DEFAULT = {
  dental_clinic: ['dental'], dialysis_center: ['hemodialysis'], animal_bite_center: ['animal_bite'],
  tb_dots_center: ['tb_treatment'], laboratory: ['other_laboratory'], maternity_clinic: ['birthing'],
  mental_health_clinic: ['mental_health'], rehabilitation_center: ['rehabilitation']
};

function servicesFor(category, tags, extra = []) {
  const set = new Map();
  const add = (code, note, source) => { if (code && !set.has(code)) set.set(code, { code, status: 'pending_verification', notes: note, source }); };
  for (const code of CATEGORY_DEFAULT[category] || []) add(code, 'Implied by the facility type; confirm with the facility.', LIST_SOURCE);
  for (const s of String(tags['healthcare:speciality'] || '').split(';').map(x => x.trim().toLowerCase()).filter(Boolean)) {
    if (s === 'general' && CLINICAL.has(category)) add('general_consultation', 'OSM tag healthcare:speciality=general', OSM_SOURCE);
    else if (s === 'paediatrics' && CLINICAL.has(category)) add('pediatric', 'OSM tag healthcare:speciality=paediatrics', OSM_SOURCE);
    else if (SPECIALITY[s]) add(SPECIALITY[s], `OSM tag healthcare:speciality=${s}`, OSM_SOURCE);
  }
  if (/physiotherapist/.test(tags.healthcare || '')) add('physical_therapy', 'OSM tag healthcare=physiotherapist', OSM_SOURCE);
  if (/psychotherapist/.test(tags.healthcare || '')) add('psychological', 'OSM tag healthcare=psychotherapist', OSM_SOURCE);
  for (const x of extra) add(x.service, x.note, OSM_SOURCE);
  return [...set.values()];
}

function osmCategory(e) {
  const t = e.tags || {};
  const name = (t.name || '').toLowerCase();
  const hc = t.healthcare || '';
  if (t.amenity === 'hospital') return 'hospital';
  if (/animal bite/.test(name)) return 'animal_bite_center';
  if (/industrial clinic/.test(name)) return 'occupational_health_clinic';
  if (/barangay .*health (center|station)/.test(name) || t.amenity === 'health_post') return 'barangay_health_station';
  if (t.amenity === 'pharmacy' || hc === 'pharmacy') return 'pharmacy';
  if (t.amenity === 'dentist' || hc === 'dentist') return 'dental_clinic';
  if (t.shop === 'optician' || hc === 'optometrist') return 'eye_clinic';
  if (hc === 'laboratory') return 'laboratory';
  if (hc === 'dialysis' || /dialysis/i.test(t['healthcare:speciality'] || '')) return 'dialysis_center';
  if (hc === 'psychotherapist' || hc === 'rehabilitation') return 'mental_health_clinic';
  if (/physiotherapist|occupational_therapist|speech_therapist/.test(hc)) return 'rehabilitation_center';
  if (['clinic', 'doctors'].includes(t.amenity) || ['clinic', 'doctor'].includes(hc)) return 'medical_clinic';
  return null;
}

const EXCLUDED = new Set(list.osm_excluded.elements.map(x => x.osm).filter(x => !x.startsWith('*')));
const GENERIC = new Set(['dental clinic', 'laboratory', 'x ray', 'emergency room', 'triage', 'hospital laboratory',
  'hospital pharmacy', 'ct scan', 'eent clinic', 'clinic', 'pharmacy']);

function baseRecord({ name, alternate_names = [], category, ownership = null, primary_source, verification_notes }) {
  return {
    name, alternate_names, category, ownership, managing_institution: null, description: null,
    street_address: null, barangay_psgc: null, district: null,
    latitude: null, longitude: null, location_status: 'unlocated', location_source: null,
    osm_type: null, osm_id: null, source_reference: null, primary_source,
    contacts: [], hours: [], is_24_hours: false, hours_notes: null,
    access_restrictions: null, operational_status: 'unknown', services: [],
    verification_notes: verification_notes || null
  };
}

function applyOsm(rec, e) {
  const t = e.tags || {};
  const { lat, lng } = posOf(e);
  rec.latitude = Number(lat.toFixed(6));
  rec.longitude = Number(lng.toFixed(6));
  rec.location_status = 'mapped';
  rec.location_source = OSM_SOURCE;
  rec.osm_type = e.type;
  rec.osm_id = e.id;
  rec.source_reference = `https://www.openstreetmap.org/${e.type}/${e.id}`;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  rec.street_address = street || null;
  const b = barangayAt(lat, lng);
  if (b) rec.barangay_psgc = b.psgc_code;
  rec.contacts = contactsFrom(t);
  const oh = parseOpeningHours(t.opening_hours);
  if (oh && oh.is24) rec.is_24_hours = true;
  else if (oh) rec.hours = oh.rows;
  if (t.opening_hours) rec.hours_notes = `Opening hours from OpenStreetMap ("${t.opening_hours}"); confirm with the facility.`;
  if (t['operator:type'] === 'private' && !rec.ownership) rec.ownership = 'private';
  if (t['operator:type'] === 'government' && !rec.ownership) rec.ownership = 'public';
  if (t.operator && /city of lipa/i.test(t.operator)) rec.managing_institution = 'City Government of Lipa (per OpenStreetMap operator tag)';
}

const facilities = [];
const usedOsm = new Set();

for (const item of list.facilities) {
  const rec = baseRecord({
    name: item.name, alternate_names: item.alternate_names || [], category: item.category,
    ownership: item.ownership || null, primary_source: LIST_SOURCE, verification_notes: item.notes
  });
  rec.district = item.district || null;
  rec.access_restrictions = item.access_restrictions || null;
  let tags = {};
  if (item.osm) {
    const e = osmIndex.get(item.osm);
    if (!e) throw new Error(`OSM element ${item.osm} for "${item.name}" not found in raw data`);
    usedOsm.add(item.osm);
    applyOsm(rec, e);
    tags = e.tags || {};
    if (tags.name && norm(tags.name) !== norm(item.name) && !rec.alternate_names.includes(tags.name)) rec.alternate_names.push(tags.name);
  }
  if (!rec.barangay_psgc && item.barangay) {
    const b = barangays.find(x => norm(x.name) === norm(item.barangay));
    if (b) rec.barangay_psgc = b.psgc_code;
  }
  (item.related_osm || []).forEach(r => usedOsm.add(r.osm));
  rec.services = servicesFor(item.category, tags, item.related_osm || []);
  facilities.push(rec);
}

const skipped = [];
for (const e of rawHealth.elements) {
  const key = `${e.type}/${e.id}`;
  const t = e.tags || {};
  if (usedOsm.has(key) || EXCLUDED.has(key)) continue;
  if (!t.name || GENERIC.has(norm(t.name))) { skipped.push(`${key} (unnamed/generic: ${t.name || '-'})`); continue; }
  if (t.shop === 'medical_supply' || t.amenity === 'social_facility') { skipped.push(`${key} (${t.name}: out of scope)`); continue; }
  const category = osmCategory(e);
  if (!category) { skipped.push(`${key} (${t.name}: no category match)`); continue; }
  const rec = baseRecord({ name: t.name.trim(), category, primary_source: OSM_SOURCE,
    verification_notes: 'Found in OpenStreetMap; not in the initial research list. Confirm that it operates and offers healthcare services.' });
  applyOsm(rec, e);
  if (category === 'barangay_health_station' && !rec.ownership) rec.ownership = 'public';
  if (category === 'occupational_health_clinic') rec.verification_notes += ' Category inferred from the name ("Industrial Clinic").';
  if (category === 'mental_health_clinic' && t.healthcare === 'rehabilitation') {
    rec.verification_notes += ' OSM tags describe substance-use rehabilitation (behavior; detox; counseling).';
  }
  rec.services = servicesFor(category, t);
  facilities.push(rec);
}

// flag same-name records so admins can confirm whether they are branches or duplicates
const byName = new Map();
facilities.forEach(f => { const k = norm(f.name); byName.set(k, (byName.get(k) || 0) + 1); });
facilities.forEach(f => {
  const n = byName.get(norm(f.name));
  if (n > 1) f.verification_notes = `${f.verification_notes || ''} ${n} records share this name: confirm whether they are separate branches.`.trim();
});

write('seeds/facilities.seed.json', {
  generated_on: RETRIEVED,
  note: 'All records are imported with workflow status "pending_verification". Located records have location status "mapped" (not "verified").',
  counts: {
    total: facilities.length,
    located: facilities.filter(f => f.latitude !== null).length,
    unlocated: facilities.filter(f => f.latitude === null).length,
    from_list: list.facilities.length
  },
  facilities
});
console.log(`facilities: ${facilities.length} (located ${facilities.filter(f => f.latitude !== null).length}), skipped OSM elements: ${skipped.length}`);
if (process.argv.includes('--verbose')) console.log(skipped.join('\n'));
