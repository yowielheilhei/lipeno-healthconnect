-- 006_icon_compatibility.sql
-- Replaces emoji icons from Emoji 13/14 (lungs, X-ray) that Windows 10 and older
-- Android phones cannot display (they render as empty boxes) with long-supported ones.
-- Only the icon column changes; codes, names, and assignments are untouched.

UPDATE facility_categories SET icon = '😷' WHERE code = 'tb_dots_center' AND icon = '🫁';

UPDATE service_categories SET icon = '🦴' WHERE code = 'diagnostic_imaging' AND icon = '🩻';

UPDATE healthcare_services SET icon = '🦴' WHERE code = 'xray' AND icon = '🩻';
UPDATE healthcare_services SET icon = '🎗️' WHERE code = 'mammography' AND icon = '🩻';
UPDATE healthcare_services SET icon = '😷' WHERE code = 'tb_treatment' AND icon = '🫁';
