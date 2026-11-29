-- The reservations of the race date (psql variable race_date), one row per space: the plate suffix the board must show
-- (ReservationMapper.plateSuffix: the last 3 characters) and the ids the Redis reservation cache keeps
-- (s:<space> = vehicle:user:suffix, v:<vehicle> = space:user:reservation:price). READ-ONLY.
SELECT r.space_id, right(v.plate, 3) AS suffix, r.vehicle_id, r.user_id, r.id AS reservation_id, r.price_cents
FROM reservations r JOIN vehicles v ON v.id = r.vehicle_id
WHERE r.reservation_date = :'race_date'
ORDER BY r.space_id;
