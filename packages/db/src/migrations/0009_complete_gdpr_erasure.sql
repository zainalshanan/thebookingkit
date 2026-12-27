-- ---------------------------------------------------------------------------
-- 0009: Complete GDPR erasure. Replaces anonymize_customer() from 0003.
--
-- The previous version:
--   * left the address in email_delivery_log.recipient, webhook_deliveries.payload
--     and workflow_logs.error, and left bookings.metadata, booking_events.actor,
--     free text in booking_events.metadata, and most of payments.metadata intact;
--   * matched the address case-sensitively, so 'Alice@x.com' stayed behind when
--     'alice@x.com' was erased;
--   * failed with a unique violation, erasing nothing, for a customer who was
--     erased once, came back, and asked again (customer_preferences.email);
--   * redacted routing submissions by substring, so erasing 'ann@x.com' also
--     destroyed the submissions of 'joann@x.com'.
--
-- Safe to call again for customers erased with the old version: it also cleans
-- up what that version left on their bookings.
-- ---------------------------------------------------------------------------

-- Case-insensitive pattern matching p_email as a whole address, in plain text
-- or in the text form of a jsonb value (where a newline reads as '\n').
-- 'brien@x.com' must not match in "o'brien@x.com", but must in "'brien@x.com'".
CREATE OR REPLACE FUNCTION booking_kit_email_pattern(p_email TEXT)
RETURNS TEXT AS $$
  SELECT '(?:(?<![a-z0-9._%+-])(?<!(?:^|["<])[a-z0-9._%+-]+'')|(?<=\\[bfnrt]))'
      || regexp_replace(p_email, '([\\.*+?(){}|^$\[\]])', '\\\1', 'g')
      || '(?![a-z0-9-]|\.[a-z0-9])';
$$ LANGUAGE sql IMMUTABLE;

-- Redact a metadata object, keeping what cannot identify a person: numbers,
-- booleans, identifiers (keys ending in id), and the audit trigger's own keys.
CREATE OR REPLACE FUNCTION booking_kit_redact_metadata(p_metadata JSONB)
RETURNS JSONB AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_metadata) IS DISTINCT FROM 'object' THEN p_metadata
    ELSE COALESCE((
      SELECT jsonb_object_agg(key, CASE
        WHEN jsonb_typeof(value) = 'null' THEN value
        WHEN key ~* '(email|name|phone|address)' THEN '"[REDACTED]"'::jsonb
        WHEN jsonb_typeof(value) IN ('number', 'boolean') THEN value
        WHEN jsonb_typeof(value) = 'string'
         AND key ~ '^((old_|new_)?(status|starts_at|ends_at)|update|id|.*(_id|Id))$' THEN value
        ELSE '"[REDACTED]"'::jsonb
      END)
      FROM jsonb_each(p_metadata)
    ), '{}'::jsonb)
  END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION anonymize_customer(p_email TEXT)
RETURNS jsonb AS $$
DECLARE
  v_email TEXT := lower(btrim(p_email));
  v_anon_email TEXT;
  v_pattern TEXT;
  v_booking_ids UUID[];
  v_tables_affected INTEGER := 0;
  v_rows_updated INTEGER := 0;
  v_count INTEGER;
  v_count_2 INTEGER;
BEGIN
  -- A blank address would match every booking stored without one.
  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'anonymize_customer() requires an email address'
      USING ERRCODE = '22023'; -- invalid_parameter_value
  END IF;

  -- Deterministic hash-based placeholder email
  v_anon_email := 'redacted-' || left(encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), 12)
    || '@anonymized.local';
  v_pattern := booking_kit_email_pattern(v_email);

  -- Every booking made by this customer, including ones already anonymized by
  -- an earlier call (0003 hashed the address exactly as it was passed in).
  SELECT COALESCE(array_agg(id), '{}') INTO v_booking_ids
    FROM bookings
   WHERE lower(btrim(customer_email)) = v_email
      OR customer_email IN (
        v_anon_email,
        'redacted-' || left(encode(sha256(convert_to(p_email, 'UTF8')), 'hex'), 12) || '@anonymized.local'
      );

  -- 1. bookings. metadata is free-form (notes, addresses, answers): clear it.
  UPDATE bookings
     SET customer_email = v_anon_email,
         customer_name = 'Anonymized Customer',
         customer_phone = NULL,
         metadata = '{}'::jsonb,
         updated_at = NOW()
   WHERE id = ANY (v_booking_ids)
     AND (customer_email, customer_name, customer_phone, metadata)
         IS DISTINCT FROM (v_anon_email, 'Anonymized Customer', NULL::text, '{}'::jsonb);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  -- Someone else's booking that mentions this customer (e.g. a guest list):
  -- replace the address only.
  UPDATE bookings
     SET metadata = regexp_replace(metadata::text, v_pattern, v_anon_email, 'gi')::jsonb,
         updated_at = NOW()
   WHERE metadata::text ~* v_pattern;
  GET DIAGNOSTICS v_count_2 = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count + v_count_2 > 0)::int;
  v_rows_updated := v_rows_updated + v_count + v_count_2;

  -- 2. booking_seats
  UPDATE booking_seats
     SET attendee_email = v_anon_email,
         attendee_name = 'Anonymized Attendee'
   WHERE lower(btrim(attendee_email)) = v_email;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 3. booking_questions_responses
  UPDATE booking_questions_responses
     SET response_value = '[REDACTED]'
   WHERE (booking_id = ANY (v_booking_ids) AND response_value <> '[REDACTED]')
      OR response_value ~* v_pattern;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 4. routing_submissions (no link to a booking: matched by address)
  UPDATE routing_submissions
     SET responses = '{"[REDACTED]": "[REDACTED]"}'::jsonb
   WHERE responses::text ~* v_pattern;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 5. booking_events (preserve event_type and timestamps). The table is
  -- append-only, so its guard is disabled for these updates. The lock that
  -- takes is held to the end of the transaction, so no other session can
  -- modify the audit trail meanwhile; an error rolls the change back.
  ALTER TABLE booking_events DISABLE TRIGGER prevent_booking_events_update;

  -- (The address is replaced after redacting too: it may sit in an identifier.)
  UPDATE booking_events
     SET metadata = regexp_replace(CASE
           WHEN booking_id = ANY (v_booking_ids) THEN booking_kit_redact_metadata(metadata)
           ELSE metadata
         END::text, v_pattern, v_anon_email, 'gi')::jsonb,
         actor = regexp_replace(actor, v_pattern, v_anon_email, 'gi')
   WHERE actor ~* v_pattern
      OR metadata::text ~* v_pattern
      OR (booking_id = ANY (v_booking_ids)
          AND metadata IS DISTINCT FROM booking_kit_redact_metadata(metadata));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  ALTER TABLE booking_events ENABLE TRIGGER prevent_booking_events_update;

  -- 6. payments (preserve amounts, status and provider identifiers)
  UPDATE payments
     SET metadata = regexp_replace(CASE
           WHEN booking_id = ANY (v_booking_ids) THEN booking_kit_redact_metadata(metadata)
           ELSE metadata
         END::text, v_pattern, v_anon_email, 'gi')::jsonb,
         updated_at = NOW()
   WHERE metadata::text ~* v_pattern
      OR (booking_id = ANY (v_booking_ids)
          AND metadata IS DISTINCT FROM booking_kit_redact_metadata(metadata));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 7. customer_preferences. email is unique, so keep a single anonymized row
  -- when there is already one (repeat erasure) or several spellings.
  UPDATE customer_preferences
     SET email = v_anon_email,
         anonymized_at = NOW()
   WHERE id = (
           SELECT id FROM customer_preferences
            WHERE lower(btrim(email)) = v_email
            ORDER BY created_at, id LIMIT 1
         )
     AND NOT EXISTS (SELECT 1 FROM customer_preferences WHERE email = v_anon_email);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  DELETE FROM customer_preferences WHERE lower(btrim(email)) = v_email;
  GET DIAGNOSTICS v_count_2 = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count + v_count_2 > 0)::int;
  v_rows_updated := v_rows_updated + v_count + v_count_2;

  -- 8. recurring_bookings
  UPDATE recurring_bookings
     SET customer_email = v_anon_email,
         updated_at = NOW()
   WHERE lower(btrim(customer_email)) = v_email;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 9. email_delivery_log
  UPDATE email_delivery_log
     SET recipient = v_anon_email
   WHERE recipient ~* v_pattern;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 10. webhook_deliveries: payloads carry attendees and their answers
  UPDATE webhook_deliveries
     SET payload = '{"[REDACTED]": "[REDACTED]"}'::jsonb
   WHERE payload::text ~* v_pattern
      OR COALESCE(payload #>> '{payload,bookingId}', payload ->> 'bookingId')
         = ANY (v_booking_ids::text[]);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  -- 11. workflow_logs: provider errors quote names, numbers and addresses
  UPDATE workflow_logs
     SET error = '[REDACTED]'
   WHERE (booking_id = ANY (v_booking_ids) AND error <> '[REDACTED]')
      OR error ~* v_pattern;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_tables_affected := v_tables_affected + (v_count > 0)::int;
  v_rows_updated := v_rows_updated + v_count;

  RETURN jsonb_build_object(
    'tables_affected', v_tables_affected,
    'rows_updated', v_rows_updated,
    'anonymized_email', v_anon_email
  );
END;
$$ LANGUAGE plpgsql;
