-- Money signs in the database too, as a backstop to the application rules: a reservation price is positive, a deposit
-- adds money and a reservation charge takes it. The columns are already NOT NULL (V1), and balance_cents >= 0 is
-- already checked (V1).
-- Backward compatible with the previous application version: it writes only positive deposits, charges of -price and
-- a price of 1000. Existing rows are validated here (no NOT VALID): the migration fails, and the deploy with it, if any
-- row breaks a rule.
-- PostgreSQL runs this whole migration in one transaction: it applies completely or not at all.

-- Fail fast (and retry the deploy) rather than queue behind live traffic for a table lock.
SET LOCAL lock_timeout = '5s';

ALTER TABLE reservations
    ADD CONSTRAINT ck_reservations_price_positive CHECK (price_cents > 0);

ALTER TABLE wallet_transactions
    ADD CONSTRAINT ck_wallet_transactions_amount_sign
    CHECK ((type = 'DEPOSIT' AND amount_cents > 0) OR (type = 'RESERVATION' AND amount_cents < 0));
