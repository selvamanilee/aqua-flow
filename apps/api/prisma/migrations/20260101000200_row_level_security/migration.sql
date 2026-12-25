-- Defence in depth (ADR-006). The API enforces tenancy in its data layer and connects as the table owner, which bypasses
-- these policies. Any other login (BI tools, support consoles, ad-hoc SQL) must use the aquaflow_tenant role, which can
-- only read rows of the tenant set in `app.tenant_id`. No setting means no rows.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aquaflow_tenant') THEN CREATE ROLE aquaflow_tenant NOLOGIN; END IF;
END $$;

CREATE FUNCTION current_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

DO $$
DECLARE r record;
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO aquaflow_tenant', current_schema());
  FOR r IN SELECT table_name FROM information_schema.columns
           WHERE table_schema = current_schema() AND column_name = 'tenant_id' AND table_name NOT IN ('outbox_events') LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR SELECT TO aquaflow_tenant USING (tenant_id = current_tenant())', r.table_name);
    EXECUTE format('GRANT SELECT ON %I TO aquaflow_tenant', r.table_name);
  END LOOP;
  FOREACH r.table_name IN ARRAY ARRAY['distribution_orders', 'dispatches', 'distributor_relationships'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR SELECT TO aquaflow_tenant USING (current_tenant() IN (supplier_tenant_id, buyer_tenant_id))', r.table_name);
    EXECUTE format('GRANT SELECT ON %I TO aquaflow_tenant', r.table_name);
  END LOOP;
END $$;
-- Encrypted bank details are never exposed to this role.
REVOKE SELECT ON vendor_bank_accounts FROM aquaflow_tenant;
REVOKE SELECT ON technicians FROM aquaflow_tenant;
REVOKE SELECT ON delivery_partners FROM aquaflow_tenant;
