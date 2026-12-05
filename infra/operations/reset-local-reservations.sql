-- LOCAL ONLY (docker compose), for manual testing. Never run it on GCP: use clear-all-reservations.sql there.
--
-- Resets the reservations of ONE date: deletes them and their charges, and refunds each wallet once (charges summed per
-- wallet), so every balance still equals its ledger. Users, vehicles, wallets and deposits stay.
-- Reset and verification run in ONE transaction: committed only if every check passes, otherwise rolled back.
-- Safe to rerun: a refund comes only from a charge deleted in the same transaction, so a rerun refunds nothing twice.
--
-- Stop the app (bootRun) first. Afterwards delete the Redis key parking:reservations:<date>, or the app keeps showing
-- the deleted reservations. reset-local-reservations.ps1 does all of this. To run only this file (repo root):
--   Get-Content infra\operations\reset-local-reservations.sql | docker compose exec -T postgres psql -U parking -d parking -X -v date=2026-11-29

\set ON_ERROR_STOP on
\set QUIET on
\set VERBOSITY terse

\if :{?date}
\else
    \warn 'Missing date. Usage: psql ... -v date=yyyy-MM-dd'
    DO $$ BEGIN RAISE EXCEPTION 'missing -v date=yyyy-MM-dd'; END $$;
\endif

-- A wrong date stops here, before anything changes.
SELECT :'date'::date AS reservation_date \gset

BEGIN;

-- 1. Reset: one statement, so reservations, charges and refunds change together.
WITH res AS (
    SELECT id FROM reservations WHERE reservation_date = :'reservation_date'
),
charges AS (  -- the RESERVATION ledger rows of those reservations (amount = -price)
    DELETE FROM wallet_transactions
    WHERE type = 'RESERVATION' AND reservation_id IN (SELECT id FROM res)
    RETURNING user_id, amount_cents
),
per_wallet AS (  -- one refund per wallet (wallets.user_id is unique), whatever the number of its charges
    SELECT user_id, (-sum(amount_cents))::bigint AS refund_cents FROM charges GROUP BY user_id
),
refunds AS (  -- same effect as the application's balance updates: amount and version
    UPDATE wallets w
    SET balance_cents = w.balance_cents + p.refund_cents, version = w.version + 1
    FROM per_wallet p
    WHERE w.user_id = p.user_id
    RETURNING p.refund_cents
),
removed AS (
    DELETE FROM reservations WHERE id IN (SELECT id FROM res) RETURNING price_cents
)
SELECT (SELECT count(*) FROM removed)                       AS reservations_removed,
       (SELECT coalesce(sum(price_cents), 0) FROM removed)  AS reserved_cents,
       (SELECT count(*) FROM charges)                       AS charges_removed,
       (SELECT count(*) FROM refunds)                       AS wallets_refunded,
       (SELECT coalesce(sum(refund_cents), 0) FROM refunds) AS refunded_cents
\gset

-- 2. Verify, inside the same transaction.
SELECT spaces_total, spaces_free, ledger_mismatches,
       (spaces_total = 80 AND spaces_free = 80 AND ledger_mismatches = 0
        AND :charges_removed = :reservations_removed
        AND :refunded_cents = :reserved_cents) AS ok
FROM (SELECT (SELECT count(*) FROM parking_spaces) AS spaces_total,
             (SELECT count(*) FROM parking_spaces s
              WHERE NOT EXISTS (SELECT 1 FROM reservations r
                                WHERE r.space_id = s.id AND r.reservation_date = :'reservation_date')) AS spaces_free,
             (SELECT count(*) FROM (SELECT w.user_id
                                    FROM wallets w LEFT JOIN wallet_transactions t ON t.user_id = w.user_id
                                    GROUP BY w.user_id, w.balance_cents
                                    HAVING w.balance_cents <> coalesce(sum(t.amount_cents), 0)) m) AS ledger_mismatches) v
\gset

\echo 'Reservation date      :' :reservation_date
\echo 'Reservations removed  :' :reservations_removed '(' :reserved_cents 'cents )'
\echo 'Charges removed       :' :charges_removed '(must equal reservations removed)'
\echo 'Wallets refunded      :' :wallets_refunded '(' :refunded_cents 'cents, must equal the reserved cents )'
\echo 'Free spaces           :' :spaces_free 'of' :spaces_total '(must be 80 of 80)'
\echo 'Balances != ledger    :' :ledger_mismatches '(must be 0)'

-- 3. Keep the reset only if every check passed.
\if :ok
    COMMIT;
    \echo 'PostgreSQL: all checks passed, COMMITTED.'
\else
    ROLLBACK;
    \warn 'PostgreSQL: a check FAILED, ROLLED BACK (nothing changed).'
    DO $$ BEGIN RAISE EXCEPTION 'verification failed: rolled back'; END $$;
\endif
