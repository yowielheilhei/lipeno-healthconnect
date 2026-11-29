-- =====================================================================
-- 002_reference_data.sql
-- Lookup values required by the application. Administrators can edit
-- or extend everything here (except roles) from the dashboard.
-- =====================================================================

-- ---------- roles ----------
INSERT INTO roles (code, name, description) VALUES
  ('super_admin',      'Super Administrator',      'Full system access: accounts, categories, verification and publishing of all facility information.'),
  ('healthcare_admin', 'Healthcare Administrator', 'Adds facilities, edits assigned facilities, updates services and availability, submits records for verification.')
ON CONFLICT (code) DO NOTHING;

-- ---------- ownership ----------
INSERT INTO ownership_types (code, name, description, color, sort_order) VALUES
  ('public',  'Public',  'Owned or operated by a government unit (national, provincial, city, barangay, or military).', '#3e63dd', 10),
  ('private', 'Private', 'Owned or operated by a private person, corporation, foundation, or religious organization.',   '#8e4ec6', 20)
ON CONFLICT (code) DO NOTHING;

-- ---------- health districts (Lipa City Health Office districts named in the project brief) ----------
INSERT INTO health_districts (code, name, description) VALUES
  ('urban', 'Urban District', 'Urban health district of the Lipa City Health Office. Barangay membership to be confirmed with the CHO.'),
  ('north', 'North District', 'North health district of the Lipa City Health Office. Barangay membership to be confirmed with the CHO.'),
  ('south', 'South District', 'South health district of the Lipa City Health Office. Barangay membership to be confirmed with the CHO.'),
  ('east',  'East District',  'East health district of the Lipa City Health Office. Barangay membership to be confirmed with the CHO.'),
  ('west',  'West District',  'West health district of the Lipa City Health Office. Barangay membership to be confirmed with the CHO.')
ON CONFLICT (code) DO NOTHING;

-- ---------- facility categories ----------
INSERT INTO facility_categories (code, name, description, icon, color, sort_order) VALUES
  ('hospital',                   'Hospital',                                 'Licensed public, private, or military hospitals.',                              '🏥', '#e5484d',  10),
  ('health_center',              'Public Health Center',                     'City and district health centers under the Lipa City Health Office.',           '🏛️', '#3e63dd',  20),
  ('barangay_health_station',    'Barangay Health Station',                  'Barangay-level primary care stations.',                                         '⛑️', '#30a46c',  30),
  ('medical_clinic',             'Medical & Multispecialty Clinic',          'General and specialty outpatient clinics.',                                     '🩺', '#8e4ec6',  40),
  ('laboratory',                 'Clinical Laboratory & Diagnostic Center',  'Laboratory testing, imaging, and diagnostic centers.',                          '🧪', '#f76b15',  50),
  ('dental_clinic',              'Dental Clinic',                            'General and specialty dental clinics.',                                         '🦷', '#0090ff',  60),
  ('dialysis_center',            'Dialysis Center',                          'Hemodialysis centers.',                                                         '💧', '#00a2c7',  70),
  ('eye_clinic',                 'Eye & Optical Clinic',                     'Ophthalmology, optometry, and optical clinics.',                                '👁️', '#ab4aba',  80),
  ('maternity_clinic',           'Maternity & Birthing Clinic',              'Lying-in, maternity, and birthing facilities.',                                 '🤰', '#d6409f',  90),
  ('animal_bite_center',         'Animal Bite Treatment Center',             'Animal bite treatment and anti-rabies vaccination centers.',                    '🐕', '#a18072', 100),
  ('rehabilitation_center',      'Physical Therapy & Rehabilitation Center', 'Physical therapy, rehabilitation, and pain management clinics.',                '🦽', '#46a758', 110),
  ('mental_health_clinic',       'Mental Health & Psychological Clinic',     'Psychological, psychiatric, and mental health services.',                       '🧠', '#6e56cf', 120),
  ('tb_dots_center',             'Tuberculosis (TB-DOTS) Treatment Center',  'Public and private DOTS-accredited tuberculosis treatment facilities.',          '🫁', '#978365', 130),
  ('blood_bank',                 'Blood Bank & Blood Collection Center',     'Blood banks, blood stations, and blood collection units.',                      '🩸', '#ce2c31', 140),
  ('drug_testing_center',        'Drug Testing Center',                      'DOH-accredited drug testing laboratories.',                                     '🧫', '#ad7f58', 150),
  ('vaccination_center',         'Vaccination Center',                       'Facilities whose primary function is vaccination.',                             '💉', '#3e9b4f', 160),
  ('social_hygiene_clinic',      'Social Hygiene Clinic',                    'Sexually transmitted infection screening and treatment clinics.',                '🛡️', '#e54666', 170),
  ('hiv_treatment_center',       'HIV Testing & Treatment Center',           'HIV testing, counseling, and treatment hubs.',                                  '🎀', '#c2298a', 180),
  ('cancer_center',              'Cancer Treatment Center',                  'Oncology, chemotherapy, and radiotherapy centers.',                              '🎗️', '#5b5bd6', 190),
  ('ambulatory_surgical_clinic', 'Ambulatory Surgical Clinic',               'Same-day (outpatient) surgical facilities.',                                    '🛏️', '#0d74ce', 200),
  ('audiology_clinic',           'Hearing & Audiology Clinic',               'Hearing tests and hearing aid services.',                                       '👂', '#0588f0', 210),
  ('pharmacy',                   'Pharmacy & Drugstore',                     'Mapped as healthcare-related establishments only (no inventory or sales).',     '💊', '#12a594', 220),
  ('occupational_health_clinic', 'Occupational Health Clinic',               'Pre-employment and workplace health clinics.',                                  '👷', '#b88a00', 230)
ON CONFLICT (code) DO NOTHING;

-- ---------- service categories ----------
INSERT INTO service_categories (code, name, description, icon, sort_order) VALUES
  ('diagnostic_imaging', 'Diagnostic & Imaging',            'Radiology, imaging, and cardiac diagnostics.',     '🩻', 10),
  ('laboratory',         'Laboratory Services',             'Clinical laboratory examinations.',                '🧪', 20),
  ('medical',            'Medical Services',                'Consultations and medical specialties.',           '🩺', 30),
  ('specialized',        'Specialized Healthcare',          'Specialized treatment and therapy services.',      '⚕️', 40),
  ('public_preventive',  'Public & Preventive Healthcare',  'Public health programs and preventive services.',  '🛡️', 50)
ON CONFLICT (code) DO NOTHING;

-- ---------- healthcare services ----------
INSERT INTO healthcare_services (code, name, service_category_id, synonyms, icon, sort_order)
SELECT v.code, v.name, sc.id, v.synonyms, v.icon, v.sort_order
FROM (VALUES
  -- diagnostic & imaging
  ('xray',                 'X-ray',                          'diagnostic_imaging', ARRAY['x ray','xray','radiography','radiology'],                    '🩻',  10),
  ('ct_scan',              'CT scan',                        'diagnostic_imaging', ARRAY['ct','cat scan','computed tomography'],                        '🧲',  20),
  ('mri',                  'MRI',                            'diagnostic_imaging', ARRAY['magnetic resonance imaging'],                                 '🧲',  30),
  ('ultrasound',           'Ultrasound',                     'diagnostic_imaging', ARRAY['sonography','ultrasonography','utz'],                         '📡',  40),
  ('mammography',          'Mammography',                    'diagnostic_imaging', ARRAY['mammogram','breast imaging'],                                 '🩻',  50),
  ('ecg',                  'ECG',                            'diagnostic_imaging', ARRAY['ekg','electrocardiogram','electrocardiography'],              '💓',  60),
  -- laboratory
  ('cbc',                  'Complete Blood Count',           'laboratory',         ARRAY['cbc','hematology','blood count'],                             '🩸',  10),
  ('urinalysis',           'Urinalysis',                     'laboratory',         ARRAY['urine test','ihi'],                                           '🧪',  20),
  ('blood_chemistry',      'Blood chemistry',                'laboratory',         ARRAY['fbs','lipid profile','creatinine','sgpt','blood sugar'],     '🧪',  30),
  ('blood_typing',         'Blood typing',                   'laboratory',         ARRAY['blood type','abo typing'],                                    '🩸',  40),
  ('fecalysis',            'Fecalysis',                      'laboratory',         ARRAY['stool exam','stool test','dumi'],                             '🧪',  50),
  ('drug_testing',         'Drug testing',                   'laboratory',         ARRAY['drug test','dangerous drugs test'],                           '🧫',  60),
  ('other_laboratory',     'Other laboratory examinations',  'laboratory',         ARRAY['laboratory','lab test','blood test'],                         '🧪',  70),
  -- medical
  ('general_consultation', 'General consultation',           'medical',            ARRAY['check up','checkup','konsulta','doctor'],                     '🩺',  10),
  ('pediatric',            'Pediatric consultation',         'medical',            ARRAY['pediatrics','pediatrician','bata','child doctor'],            '🧒',  20),
  ('internal_medicine',    'Internal medicine',              'medical',            ARRAY['internist'],                                                  '🩺',  30),
  ('cardiology',           'Cardiology',                     'medical',            ARRAY['cardiologist','heart doctor','puso'],                         '❤️',  40),
  ('dermatology',          'Dermatology',                    'medical',            ARRAY['dermatologist','skin doctor','balat'],                        '🧴',  50),
  ('ophthalmology',        'Ophthalmology',                  'medical',            ARRAY['ophthalmologist','eye doctor','mata','eye check up'],         '👁️',  60),
  ('ent',                  'ENT consultation',               'medical',            ARRAY['ear nose throat','otolaryngology','ent doctor'],              '👂',  70),
  ('dental',               'Dental consultation',            'medical',            ARRAY['dentist','dental','ngipin','tooth extraction','bunot'],       '🦷',  80),
  ('obgyn',                'OB-GYN consultation',            'medical',            ARRAY['ob gyn','obstetrics','gynecology','obstetrician'],            '🤰',  90),
  ('emergency_room',       'Emergency room',                 'medical',            ARRAY['er','emergency'],                                             '🚑', 100),
  -- specialized
  ('hemodialysis',         'Hemodialysis',                   'specialized',        ARRAY['dialysis','kidney'],                                          '💧',  10),
  ('physical_therapy',     'Physical therapy',               'specialized',        ARRAY['pt','physiotherapy','physical therapist'],                    '🦽',  20),
  ('rehabilitation',       'Rehabilitation',                 'specialized',        ARRAY['rehab','rehabilitation medicine'],                            '🦽',  30),
  ('psychological',        'Psychological consultation',     'specialized',        ARRAY['psychologist','psychological assessment','psych test'],       '🧠',  40),
  ('mental_health',        'Mental health counseling',       'specialized',        ARRAY['counseling','counselling','mental health','therapy'],         '🧠',  50),
  ('cancer_treatment',     'Cancer treatment',               'specialized',        ARRAY['oncology','chemotherapy','chemo','radiotherapy'],             '🎗️',  60),
  ('audiology',            'Audiology services',             'specialized',        ARRAY['hearing test','audiometry','hearing aid'],                    '👂',  70),
  -- public & preventive
  ('vaccination',          'Vaccination',                    'public_preventive',  ARRAY['vaccine','bakuna','flu shot'],                                '💉',  10),
  ('immunization',         'Immunization',                   'public_preventive',  ARRAY['bakuna','childhood immunization','epi'],                      '💉',  20),
  ('family_planning',      'Family planning',                'public_preventive',  ARRAY['contraception','birth control','pills','implant'],            '👪',  30),
  ('prenatal_care',        'Prenatal care',                  'public_preventive',  ARRAY['pre-natal','prenatal check up','buntis','antenatal'],         '🤰',  40),
  ('postnatal_care',       'Postnatal care',                 'public_preventive',  ARRAY['post-natal','postpartum'],                                    '👶',  50),
  ('animal_bite',          'Animal bite treatment',          'public_preventive',  ARRAY['dog bite','cat bite','kagat ng aso','abtc'],                  '🐕',  60),
  ('anti_rabies',          'Anti-rabies vaccination',        'public_preventive',  ARRAY['rabies','anti rabies','arv'],                                 '💉',  70),
  ('tb_treatment',         'Tuberculosis treatment',         'public_preventive',  ARRAY['tb','tb dots','dots','tuberculosis'],                         '🫁',  80),
  ('hiv_testing',          'HIV testing',                    'public_preventive',  ARRAY['hiv test','hiv screening'],                                   '🎀',  90),
  ('health_education',     'Health education',               'public_preventive',  ARRAY['health seminar','health information'],                        '📚', 100),
  ('blood_donation',       'Blood donation',                 'public_preventive',  ARRAY['blood letting','donate blood','dugo'],                        '🩸', 110),
  ('birthing',             'Normal delivery (birthing)',     'public_preventive',  ARRAY['lying-in','panganganak','delivery','birthing'],               '👶', 120)
) AS v(code, name, cat, synonyms, icon, sort_order)
JOIN service_categories sc ON sc.code = v.cat
ON CONFLICT (code) DO NOTHING;

-- ---------- data sources ----------
INSERT INTO data_sources (name, source_type, url, license, attribution, notes) VALUES
  ('OpenStreetMap contributors', 'openstreetmap', 'https://www.openstreetmap.org', 'ODbL 1.0', '© OpenStreetMap contributors',
   'Locations and tags retrieved through the Overpass API. Community-maintained; confirm with the facility or the City Health Office before verification.'),
  ('Project initial research list', 'project_beneficiary', NULL, NULL, NULL,
   'Initial facility names and categories listed in the capstone project brief. Not verified; each record needs confirmation.'),
  ('Lipa City Health Office', 'health_office', NULL, NULL, NULL, 'Primary authority for public health centers, barangay health stations, and city health programs.'),
  ('Lipa City Government', 'government', NULL, NULL, NULL, 'Official city government announcements and directories.'),
  ('DOH National Health Facility Registry', 'nhfr', 'https://nhfr.doh.gov.ph', NULL, 'Department of Health', 'National registry of licensed health facilities.'),
  ('PhilHealth accredited health care institutions', 'philhealth', 'https://www.philhealth.gov.ph', NULL, 'PhilHealth', 'Accreditation directories of PhilHealth.'),
  ('Direct coordination with facility representative', 'direct_coordination', NULL, NULL, NULL, 'Information confirmed by an authorized representative of the facility.'),
  ('Field validation by project team', 'field_validation', NULL, NULL, NULL, 'On-site visit or GPS reading by the project team.')
ON CONFLICT DO NOTHING;
