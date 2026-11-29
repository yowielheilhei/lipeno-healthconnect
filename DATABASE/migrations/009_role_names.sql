-- 009_role_names.sql
-- Display names of the three roles, as used throughout the interface:
-- Super Administrator, Administrator (facility-level), Regular User. Codes are unchanged.
UPDATE roles SET name = 'Administrator',
       description = 'Adds healthcare facilities and maintains the information of the facilities assigned to the account.'
 WHERE code = 'healthcare_admin';
UPDATE roles SET name = 'Regular User',
       description = 'Resident account: manages a personal profile and saved healthcare facilities.'
 WHERE code = 'registered_user';
