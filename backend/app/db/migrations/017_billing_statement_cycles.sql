ALTER TABLE billing_config ADD COLUMN scan_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE billing_statement ADD COLUMN scan_id uuid;
UPDATE billing_statement SET scan_id = (SELECT scan_id FROM billing_config);
ALTER TABLE billing_statement ALTER COLUMN scan_id SET NOT NULL;
