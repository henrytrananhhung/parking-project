-- The 8 PM race (race-test.js), after the race: the per-racer facts behind the requirement. READ-ONLY.
-- Run by run-load-test.ps1 and vm-load-test.ps1 (Complete-Race, psql through the bastion) with psql variables:
--   tag        the seed batch (yyyyMMdd-HHmmss): the racers are gcplt-<tag>-00001 .. gcplt-<tag>-<racers>
--   racers     the number of racers (race-test.js races the first RACE_USERS seeded users, in seed order)
--   race_date  the date the board showed (the server's "tomorrow")
--   race_at    the race moment (ISO, UTC); charges and reservations since 30 s before it (clock differences between the
--              generator and the service) belong to the race. Nobody reserves in the 30 s before it: the racers only
--              get ready (GET /api/wallet), and the lot was checked empty.
--   price_cents the price the requirement sets ($10 per space per day = 1000), passed by the script and deliberately
--              not read from the service: a wrongly configured price must fail these checks.
-- One row per check: item | actual | expected (the script compares the two). Money in cents. Charges are
-- RESERVATION ledger rows; deposits (the seed's, possibly seconds before the race) are not charges.
WITH params AS (
    SELECT :'race_date'::date AS d, (:'race_at')::timestamptz - interval '30 seconds' AS since, (:racers)::int AS n
),
racer AS (
    SELECT u.id FROM users u, params p
    WHERE u.username ~ ('^gcplt-' || :'tag' || '-[0-9]{5}$') AND right(u.username, 5)::int <= p.n
),
winner AS (
    SELECT r.id AS reservation_id, r.user_id FROM reservations r, params p
    WHERE r.reservation_date = p.d AND r.user_id IN (SELECT id FROM racer)
),
loser AS (
    SELECT id AS user_id FROM racer WHERE id NOT IN (SELECT user_id FROM winner)
),
new_ledger AS (
    SELECT t.* FROM wallet_transactions t, params p WHERE t.created_at >= p.since AND t.user_id IN (SELECT id FROM racer)
)
SELECT 'racers (seeded users 1-' || p.n || ' of batch ' || :'tag' || ')' AS item, (SELECT count(*) FROM racer)::text AS actual,
       p.n::text AS expected FROM params p
UNION ALL
SELECT 'racers without exactly one vehicle', count(*)::text, '0'
FROM racer x WHERE (SELECT count(*) FROM vehicles v WHERE v.user_id = x.id) <> 1
UNION ALL
SELECT 'distinct plate suffixes (last 3 characters) among the racers', count(DISTINCT right(v.plate, 3))::text,
       (SELECT count(*) FROM racer)::text
FROM vehicles v WHERE v.user_id IN (SELECT id FROM racer)
UNION ALL
SELECT 'reservations for ' || p.d, (SELECT count(*) FROM reservations r WHERE r.reservation_date = p.d)::text, least(p.n, 80)::text
FROM params p
UNION ALL
SELECT 'reservations for ' || p.d || ' held by racers', (SELECT count(*) FROM winner)::text, least(p.n, 80)::text FROM params p
UNION ALL
SELECT 'reservation date = the day after the race moment (Asia/Ho_Chi_Minh)', p.d::text,
       (((:'race_at')::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1)::text
FROM params p
UNION ALL
SELECT 'racer reservations for another date made since the race', count(*)::text, '0'
FROM reservations r, params p WHERE r.user_id IN (SELECT id FROM racer) AND r.reservation_date <> p.d AND r.created_at >= p.since
UNION ALL
SELECT 'winners charged exactly once, $' || to_char((:price_cents)::bigint / 100.0, 'FM999999990.00')
           || ', for their reservation', count(*)::text, (SELECT count(*) FROM winner)::text
FROM winner w
WHERE (SELECT count(*) FROM wallet_transactions t WHERE t.reservation_id = w.reservation_id) = 1
  AND EXISTS (SELECT 1 FROM wallet_transactions t WHERE t.reservation_id = w.reservation_id AND t.user_id = w.user_id
              AND t.type = 'RESERVATION' AND t.amount_cents = -(:price_cents)::bigint)
UNION ALL
SELECT 'winners with another charge since the race', count(DISTINCT t.user_id)::text, '0'
FROM new_ledger t JOIN winner w ON w.user_id = t.user_id
WHERE t.type = 'RESERVATION' AND t.reservation_id IS DISTINCT FROM w.reservation_id
UNION ALL
SELECT 'losers charged since the race', count(DISTINCT t.user_id)::text, '0'
FROM new_ledger t WHERE t.user_id IN (SELECT user_id FROM loser) AND t.type = 'RESERVATION'
UNION ALL
SELECT 'losers with a balance below $' || to_char((:price_cents)::bigint / 100.0, 'FM999999990.00'), count(*)::text, '0'
FROM wallets w WHERE w.user_id IN (SELECT user_id FROM loser) AND w.balance_cents < (:price_cents)::bigint;
