-- Rollback for 007_constraint_names.sql (run before 004_down.sql when rolling back further)
BEGIN;
ALTER TABLE administrator_facilities RENAME CONSTRAINT administrator_facilities_user_id_fkey     TO user_facility_assignments_user_id_fkey;
ALTER TABLE administrator_facilities RENAME CONSTRAINT administrator_facilities_facility_id_fkey TO user_facility_assignments_facility_id_fkey;
ALTER TABLE administrator_facilities RENAME CONSTRAINT administrator_facilities_assigned_by_fkey TO user_facility_assignments_assigned_by_fkey;
ALTER TABLE healthcare_facilities RENAME CONSTRAINT healthcare_facilities_primary_category_id_fkey TO healthcare_facilities_category_id_fkey;
ALTER TABLE facility_services RENAME CONSTRAINT facility_services_service_schedule_check TO facility_services_schedule_notes_check;
ALTER TABLE facility_services RENAME CONSTRAINT facility_services_service_notes_check    TO facility_services_notes_check;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('administrator_facilities', 'administrator_facilities_user_id_not_null',          'user_facility_assignments_user_id_not_null'),
      ('administrator_facilities', 'administrator_facilities_facility_id_not_null',      'user_facility_assignments_facility_id_not_null'),
      ('administrator_facilities', 'administrator_facilities_assigned_at_not_null',      'user_facility_assignments_assigned_at_not_null'),
      ('healthcare_facilities',    'healthcare_facilities_publication_status_not_null',  'healthcare_facilities_workflow_status_not_null'),
      ('healthcare_facilities',    'healthcare_facilities_primary_category_id_not_null', 'healthcare_facilities_category_id_not_null')
    ) AS t(tbl, old_name, new_name)
  LOOP
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = r.tbl::regclass AND conname = r.old_name) THEN
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.tbl, r.old_name, r.new_name);
    END IF;
  END LOOP;
END $$;
DELETE FROM schema_migrations WHERE filename = '007_constraint_names.sql';
COMMIT;
