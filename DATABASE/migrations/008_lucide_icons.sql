-- 008_lucide_icons.sql
-- The interface no longer uses emoji. Category and service icons are now Lucide icon names
-- (https://lucide.dev), rendered as SVG by public/js/icons.js. Only the icon column changes.
-- Rollback: db/rollback/008_down.sql

ALTER TABLE facility_categories DROP CONSTRAINT IF EXISTS facility_categories_icon_check;
ALTER TABLE service_categories  DROP CONSTRAINT IF EXISTS service_categories_icon_check;
ALTER TABLE healthcare_services DROP CONSTRAINT IF EXISTS healthcare_services_icon_check;

UPDATE facility_categories c SET icon = m.icon FROM (VALUES
  ('hospital', 'hospital'), ('health_center', 'building-2'), ('barangay_health_station', 'house-plus'),
  ('medical_clinic', 'stethoscope'), ('laboratory', 'flask-conical'), ('dental_clinic', 'smile'),
  ('dialysis_center', 'droplets'), ('eye_clinic', 'eye'), ('maternity_clinic', 'baby'),
  ('animal_bite_center', 'dog'), ('rehabilitation_center', 'accessibility'), ('mental_health_clinic', 'brain'),
  ('tb_dots_center', 'wind'), ('blood_bank', 'droplet'), ('drug_testing_center', 'test-tube'),
  ('vaccination_center', 'syringe'), ('social_hygiene_clinic', 'shield-plus'), ('hiv_treatment_center', 'ribbon'),
  ('cancer_center', 'hand-heart'), ('ambulatory_surgical_clinic', 'bed'), ('audiology_clinic', 'ear'),
  ('pharmacy', 'pill'), ('occupational_health_clinic', 'hard-hat')
) AS m(code, icon) WHERE c.code = m.code;

UPDATE service_categories c SET icon = m.icon FROM (VALUES
  ('diagnostic_imaging', 'scan'), ('laboratory', 'flask-conical'), ('medical', 'stethoscope'),
  ('specialized', 'heart-pulse'), ('public_preventive', 'shield-check')
) AS m(code, icon) WHERE c.code = m.code;

UPDATE healthcare_services s SET icon = m.icon FROM (VALUES
  ('xray', 'bone'), ('cbc', 'droplet'), ('general_consultation', 'stethoscope'), ('hemodialysis', 'droplets'),
  ('vaccination', 'syringe'), ('ct_scan', 'scan-line'), ('urinalysis', 'test-tube'), ('pediatric', 'baby'),
  ('physical_therapy', 'accessibility'), ('immunization', 'syringe'), ('mri', 'scan'), ('blood_chemistry', 'test-tubes'),
  ('internal_medicine', 'stethoscope'), ('rehabilitation', 'person-standing'), ('family_planning', 'users'),
  ('ultrasound', 'audio-waveform'), ('blood_typing', 'droplet'), ('cardiology', 'heart'), ('psychological', 'brain'),
  ('prenatal_care', 'baby'), ('mammography', 'ribbon'), ('fecalysis', 'test-tube'), ('dermatology', 'hand'),
  ('mental_health', 'brain'), ('postnatal_care', 'baby'), ('ecg', 'heart-pulse'), ('drug_testing', 'test-tube-diagonal'),
  ('ophthalmology', 'eye'), ('cancer_treatment', 'hand-heart'), ('animal_bite', 'dog'), ('other_laboratory', 'microscope'),
  ('ent', 'ear'), ('audiology', 'ear'), ('anti_rabies', 'syringe'), ('dental', 'smile'), ('tb_treatment', 'wind'),
  ('obgyn', 'baby'), ('hiv_testing', 'ribbon'), ('emergency_room', 'ambulance'), ('health_education', 'book-open'),
  ('blood_donation', 'droplet'), ('birthing', 'baby')
) AS m(code, icon) WHERE s.code = m.code;

-- anything else (entries added by administrators) gets a neutral icon
UPDATE facility_categories SET icon = 'map-pin'  WHERE icon !~ '^[a-z0-9]+(-[a-z0-9]+)*$';
UPDATE service_categories  SET icon = 'list'     WHERE icon !~ '^[a-z0-9]+(-[a-z0-9]+)*$';
UPDATE healthcare_services SET icon = 'activity' WHERE icon IS NOT NULL AND icon !~ '^[a-z0-9]+(-[a-z0-9]+)*$';

ALTER TABLE facility_categories ADD CONSTRAINT facility_categories_icon_check
  CHECK (icon ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(icon) <= 40);
ALTER TABLE service_categories ADD CONSTRAINT service_categories_icon_check
  CHECK (icon ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(icon) <= 40);
ALTER TABLE healthcare_services ADD CONSTRAINT healthcare_services_icon_check
  CHECK (icon IS NULL OR (icon ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(icon) <= 40));
