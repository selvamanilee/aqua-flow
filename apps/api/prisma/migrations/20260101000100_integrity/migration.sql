-- Integrity rules that the Prisma schema language cannot express.

-- Null-safe uniqueness ------------------------------------------------------------------
CREATE UNIQUE INDEX user_roles_tenant ON user_roles (user_id, role_id, tenant_id) WHERE tenant_id IS NOT NULL;
CREATE UNIQUE INDEX user_roles_global ON user_roles (user_id, role_id) WHERE tenant_id IS NULL;
CREATE UNIQUE INDEX vendor_bank_accounts_primary ON vendor_bank_accounts (vendor_id) WHERE is_primary;
CREATE UNIQUE INDEX customer_addresses_default ON customer_addresses (customer_id) WHERE is_default AND deleted_at IS NULL;
CREATE UNIQUE INDEX warehouses_default ON warehouses (tenant_id) WHERE is_default;
CREATE UNIQUE INDEX organizations_primary ON organizations (tenant_id) WHERE is_primary;
-- One open delivery per vendor order, one open assignment per ticket, one live payout per statement.
CREATE UNIQUE INDEX delivery_assignments_open ON delivery_assignments (vendor_order_id) WHERE status IN ('ASSIGNED', 'ACCEPTED', 'OUT_FOR_DELIVERY');
CREATE UNIQUE INDEX service_assignments_open ON service_assignments (ticket_id) WHERE status IN ('ASSIGNED', 'ACCEPTED');
CREATE UNIQUE INDEX service_assignments_slot ON service_assignments (technician_id, scheduled_date, slot) WHERE status IN ('ASSIGNED', 'ACCEPTED');
CREATE UNIQUE INDEX payout_records_live ON payout_records (beneficiary_type, statement_id) WHERE status <> 'CANCELLED';
CREATE UNIQUE INDEX refunds_open_vendor_order ON refunds (vendor_order_id) WHERE vendor_order_id IS NOT NULL AND status IN ('REQUESTED', 'PROCESSING');

-- Search ----------------------------------------------------------------------------------
CREATE INDEX products_search ON products USING gin (to_tsvector('simple', name || ' ' || coalesce(brand, '') || ' ' || coalesce(description, '')));
CREATE INDEX background_jobs_ready ON background_jobs (priority DESC, run_at) WHERE status IN ('PENDING', 'RUNNING');
CREATE INDEX outbox_events_ready ON outbox_events (available_at) WHERE status = 'PENDING';

-- Stock can never go negative or be promised twice -------------------------------------------
ALTER TABLE inventory ADD CONSTRAINT inventory_quantities CHECK (on_hand >= 0 AND reserved >= 0 AND reserved <= on_hand AND damaged >= 0);
ALTER TABLE product_inventory ADD CONSTRAINT product_inventory_available CHECK (available >= 0);
ALTER TABLE raw_materials ADD CONSTRAINT raw_materials_stock CHECK (stock_qty >= 0);
ALTER TABLE jar_allocations ADD CONSTRAINT jar_allocations_balance CHECK (outstanding = issued - returned - lost_or_damaged AND outstanding >= 0 AND deposit_held >= 0);
ALTER TABLE stock_transfers ADD CONSTRAINT stock_transfers_distinct CHECK (from_warehouse_id <> to_warehouse_id);
ALTER TABLE distributor_relationships ADD CONSTRAINT distributor_relationships_distinct CHECK (supplier_tenant_id <> buyer_tenant_id);
ALTER TABLE distribution_order_items ADD CONSTRAINT distribution_items_progress CHECK (dispatched_qty BETWEEN 0 AND quantity AND received_qty + damaged_qty <= dispatched_qty);

-- Positive quantities -----------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cart_items', 'order_items', 'stock_transfer_items', 'distribution_order_items', 'dispatch_items', 'subscription_items',
    'service_quotation_items', 'service_work_order_items', 'service_parts_usage', 'purchase_order_items', 'jar_transactions', 'damaged_assets', 'production_rejections'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (quantity > 0)', t, t || '_quantity_positive');
  END LOOP;
END $$;

-- Money ---------------------------------------------------------------------------------------
ALTER TABLE wallets ADD CONSTRAINT wallets_balance CHECK (balance >= 0);
ALTER TABLE payments ADD CONSTRAINT payments_amounts CHECK (amount > 0 AND refunded_amount >= 0 AND refunded_amount <= amount);
ALTER TABLE refunds ADD CONSTRAINT refunds_amount CHECK (amount > 0);
ALTER TABLE payout_records ADD CONSTRAINT payout_records_amount CHECK (amount > 0);
ALTER TABLE payout_records ADD CONSTRAINT payout_success_needs_provider_reference CHECK (status <> 'SUCCEEDED' OR (provider_payout_id IS NOT NULL AND completed_at IS NOT NULL));
ALTER TABLE invoices ADD CONSTRAINT invoices_amounts CHECK (total >= 0 AND amount_paid >= 0 AND amount_paid + amount_credited <= total);
ALTER TABLE product_prices ADD CONSTRAINT product_prices_valid CHECK (price > 0 AND min_qty >= 1);
ALTER TABLE corporate_accounts ADD CONSTRAINT corporate_credit CHECK (credit_used >= 0 AND credit_used <= credit_limit);
ALTER TABLE orders ADD CONSTRAINT orders_total CHECK (grand_total >= 0);
ALTER TABLE product_reviews ADD CONSTRAINT product_reviews_rating CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE service_feedback ADD CONSTRAINT service_feedback_rating CHECK (rating BETWEEN 1 AND 5);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['products', 'service_products', 'amc_plans'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (gst_rate BETWEEN 0 AND 100)', t, t || '_gst_rate');
  END LOOP;
END $$;

-- Ledgers are append-only: only the settlement link may ever change ----------------------------
CREATE FUNCTION protect_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Ledger entries are immutable' USING ERRCODE = 'restrict_violation'; END IF;
  IF (to_jsonb(NEW) - 'settlement_id' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'settlement_id' - 'updated_at') THEN
    RAISE EXCEPTION 'Ledger entries are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_ledger', 'seller_ledger', 'technician_ledger', 'delivery_partner_ledger'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION protect_ledger()', t || '_immutable', t);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (amount > 0)', t, t || '_amount_positive');
  END LOOP;
END $$;

-- Audit history is append-only. The retention job opts in explicitly for the length of its transaction.
CREATE FUNCTION protect_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.retention', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Audit records are immutable' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION protect_audit();

-- Wake workers and API instances without a message broker ---------------------------------------
CREATE FUNCTION notify_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_notify('aquaflow_work', TG_TABLE_NAME); RETURN NULL; END $$;
CREATE TRIGGER background_jobs_notify AFTER INSERT ON background_jobs FOR EACH STATEMENT EXECUTE FUNCTION notify_work();
CREATE TRIGGER outbox_events_notify AFTER INSERT ON outbox_events FOR EACH STATEMENT EXECUTE FUNCTION notify_work();

-- A reseller lists a supplier's variant at most once.
CREATE UNIQUE INDEX product_variants_source ON product_variants (tenant_id, source_variant_id) WHERE source_variant_id IS NOT NULL;
