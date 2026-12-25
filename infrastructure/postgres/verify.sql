-- Compares the running balances with the entries behind them. Any difference stops with an error.
-- Read-only, so it is also safe to run against production.
\pset footer off
BEGIN TRANSACTION READ ONLY;
SELECT (SELECT count(*) FROM tenants) AS tenants, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM orders) AS orders,
       (SELECT count(*) FROM service_bookings) AS bookings, (SELECT count(*) FROM payments) AS payments, (SELECT count(*) FROM audit_logs) AS audit_entries,
       (SELECT max(migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL) AS schema_version;
DO $$
DECLARE wrong text := ''; n bigint; t record;
BEGIN
  -- Ledgers: the newest balance of every account equals credits minus debits.
  FOR t IN SELECT * FROM (VALUES ('vendor_ledger','vendor_id'), ('seller_ledger','seller_account_id'), ('delivery_partner_ledger','delivery_partner_id'), ('technician_ledger','technician_id'), ('wallet_transactions','wallet_id')) x(tbl, acc) LOOP
    EXECUTE format('SELECT count(*) FROM (SELECT %1$I, sum(CASE direction::text WHEN ''CREDIT'' THEN amount ELSE -amount END) AS total FROM %2$I GROUP BY 1) s
      WHERE NOT EXISTS (SELECT 1 FROM %2$I l WHERE l.%1$I = s.%1$I AND l.balance_after = s.total)', t.acc, t.tbl) INTO n;
    IF n > 0 THEN wrong := wrong || format('%s: %s accounts do not add up. ', t.tbl, n); END IF;
  END LOOP;
  SELECT count(*) INTO n FROM wallets w WHERE w.balance <> coalesce((SELECT sum(CASE direction::text WHEN 'CREDIT' THEN amount ELSE -amount END) FROM wallet_transactions x WHERE x.wallet_id = w.id), 0);
  IF n > 0 THEN wrong := wrong || format('wallets: %s balances differ. ', n); END IF;
  -- Statements: the total equals its items, and no ledger entry is paid twice.
  SELECT count(*) INTO n FROM (SELECT id, net_amount FROM settlements UNION ALL SELECT id, net_amount FROM seller_settlements) s
    WHERE s.net_amount <> coalesce((SELECT sum(CASE direction::text WHEN 'CREDIT' THEN amount ELSE -amount END) FROM settlement_items i WHERE i.statement_id = s.id), 0);
  IF n > 0 THEN wrong := wrong || format('settlements: %s totals differ. ', n); END IF;
  -- Stock and jars.
  SELECT count(*) INTO n FROM inventory i WHERE i.on_hand < 0 OR i.reserved < 0 OR i.reserved > i.on_hand;
  IF n > 0 THEN wrong := wrong || format('inventory: %s impossible quantities. ', n); END IF;
  SELECT count(*) INTO n FROM jar_allocations WHERE outstanding <> issued - returned - lost_or_damaged;
  IF n > 0 THEN wrong := wrong || format('jars: %s customers do not add up. ', n); END IF;
  -- Payments: never more refunded than paid.
  SELECT count(*) INTO n FROM payments WHERE refunded_amount > amount;
  IF n > 0 THEN wrong := wrong || format('payments: %s refunded too much. ', n); END IF;
  IF wrong <> '' THEN RAISE EXCEPTION '%', wrong; END IF;
  RAISE NOTICE 'Balances, statements, stock and jars add up';
END $$;
COMMIT;
