-- ---------------------------------------------------------------------------
-- 0008: Upgrade repairs, integrity checks, and missing indexes.
--
-- Safe on populated databases: a CHECK constraint is only added when every
-- existing row satisfies it. If some rows do not, the constraint is skipped
-- with a WARNING naming the table; repair the rows and run the custom
-- migrations again to install it. Nothing here deletes or rewrites data.
--
-- The CHECK constraints and indexes are also declared in schema/tables.ts.
-- Keep both in sync: `drizzle-kit push` drops any that it does not know about.
-- ---------------------------------------------------------------------------

-- 1. The audit trigger writes 'updated' for non-status changes, but the value
--    was only ever added through the Drizzle schema. Without it every such
--    UPDATE on bookings fails on databases created before 0.2.1.
ALTER TYPE booking_event_type ADD VALUE IF NOT EXISTS 'updated';

-- 2. Drop the create_booking() overloads left behind by releases before 0.2.1.
--    CREATE OR REPLACE with extra parameters adds an overload instead of
--    replacing the function, which made calls that rely on the defaults fail
--    with 42725 "function create_booking(...) is not unique".
DROP FUNCTION IF EXISTS create_booking(
  UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB
);
DROP FUNCTION IF EXISTS create_booking(
  UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, UUID
);

-- 3. Audit actor: once app.current_user_id has been SET LOCAL on a connection,
--    Postgres reports it as '' (not NULL) for the rest of the session, so on a
--    pooled connection later system changes were recorded with an empty actor.
CREATE OR REPLACE FUNCTION booking_audit_trigger_fn()
RETURNS TRIGGER AS $$
DECLARE
  v_event_type booking_event_type;
  v_metadata jsonb := jsonb_build_object();
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_event_type := 'created';
    v_metadata := jsonb_build_object(
      'status', NEW.status,
      'starts_at', NEW.starts_at,
      'ends_at', NEW.ends_at,
      'customer_email', NEW.customer_email
    );
  ELSIF TG_OP = 'UPDATE' THEN
    -- Determine event type from status change
    IF NEW.status != OLD.status THEN
      v_event_type := CASE NEW.status::text
        WHEN 'confirmed' THEN 'confirmed'
        WHEN 'cancelled' THEN 'cancelled'
        WHEN 'rescheduled' THEN 'rescheduled'
        WHEN 'completed' THEN 'completed'
        WHEN 'no_show' THEN 'no_show'
        WHEN 'rejected' THEN 'rejected'
        ELSE 'updated'
      END::booking_event_type;
      v_metadata := jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status);
    ELSE
      -- Non-status change (e.g. metadata update)
      v_event_type := 'updated';
      v_metadata := jsonb_build_object('update', 'non_status_change');
    END IF;

    IF NEW.starts_at != OLD.starts_at THEN
      v_metadata := v_metadata || jsonb_build_object('old_starts_at', OLD.starts_at, 'new_starts_at', NEW.starts_at);
    END IF;
    IF NEW.ends_at != OLD.ends_at THEN
      v_metadata := v_metadata || jsonb_build_object('old_ends_at', OLD.ends_at, 'new_ends_at', NEW.ends_at);
    END IF;
  END IF;

  INSERT INTO booking_events (booking_id, event_type, actor, metadata)
  VALUES (
    NEW.id,
    v_event_type,
    COALESCE(NULLIF(current_setting('app.current_user_id', true), ''), 'system'),
    v_metadata
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 4. CHECK constraints.
--    bookings_time_range_chk matters for double-booking prevention: a booking
--    with ends_at = starts_at has an empty range, which overlaps nothing, so
--    the EXCLUDE constraints ignored it.
DO $$
DECLARE
  c        RECORD;
  v_failed BOOLEAN;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('bookings', 'bookings_time_range_chk',
        'ends_at > starts_at'),
      ('event_types', 'event_types_scheduling_chk',
        'duration_minutes > 0 AND buffer_before >= 0 AND buffer_after >= 0 AND max_seats >= 1'),
      ('event_types', 'event_types_amounts_chk',
        'price_cents >= 0 AND no_show_fee_cents >= 0 AND deposit_cents >= 0 AND deposit_percentage BETWEEN 0 AND 100'),
      ('payments', 'payments_amounts_chk',
        'amount_cents >= 0 AND refund_amount_cents >= 0'),
      ('resources', 'resources_capacity_chk',
        'capacity >= 1')
    ) AS t(tbl, name, expr)
  LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = c.name AND conrelid = c.tbl::regclass
    );

    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE NOT (%s))', c.tbl, c.expr)
      INTO v_failed;

    IF v_failed THEN
      RAISE WARNING 'Skipped constraint %: rows in "%" violate CHECK (%). Repair them and run the custom migrations again.',
        c.name, c.tbl, c.expr;
    ELSE
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', c.tbl, c.name, c.expr);
    END IF;
  END LOOP;

  -- event_types_amounts_chk covers the two checks from 0006, which were never
  -- declared in tables.ts and so were dropped by every `drizzle-kit push`.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'event_types_amounts_chk' AND conrelid = 'event_types'::regclass
  ) THEN
    ALTER TABLE event_types
      DROP CONSTRAINT IF EXISTS event_types_deposit_pct_chk,
      DROP CONSTRAINT IF EXISTS event_types_deposit_cents_chk;
  END IF;
END $$;

-- 5. Indexes for foreign keys and lookups that had none.
CREATE INDEX IF NOT EXISTS bookings_team_id_idx ON bookings(team_id);
CREATE INDEX IF NOT EXISTS bookings_recurring_booking_id_idx ON bookings(recurring_booking_id);
CREATE INDEX IF NOT EXISTS event_types_team_id_idx ON event_types(team_id);
CREATE INDEX IF NOT EXISTS payments_stripe_payment_intent_id_idx ON payments(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS workflow_logs_booking_id_idx ON workflow_logs(booking_id);

-- Created by 0005 but redundant with the UNIQUE constraint on resources.slug,
-- and unknown to tables.ts.
DROP INDEX IF EXISTS resources_slug_idx;
