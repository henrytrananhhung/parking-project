package com.parking.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import com.parking.IntegrationTestSupport;
import com.parking.exception.Constraints;

/** Account creation through the real transactional proxy: the user row and its wallet are created together or not at all. */
class AuthServiceIT extends IntegrationTestSupport {

    private static final String WALLET_FAILURE = "ck_test_wallet_insert_fails";

    @Test
    void theUserIsRolledBackWhenItsWalletCannotBeCreated() {
        // Every new wallet row now fails; existing rows are not checked (NOT VALID).
        jdbc.sql("ALTER TABLE wallets ADD CONSTRAINT " + WALLET_FAILURE + " CHECK (false) NOT VALID").update();
        try {
            assertThatThrownBy(() -> authService.createAccount("walletless", "password123"))
                    .as("not mistaken for a taken username")
                    .isInstanceOfSatisfying(DataIntegrityViolationException.class,
                            e -> assertThat(Constraints.violated(e, WALLET_FAILURE)).isTrue());
        } finally {
            jdbc.sql("ALTER TABLE wallets DROP CONSTRAINT IF EXISTS " + WALLET_FAILURE).update();
        }

        assertThat(count("SELECT count(*) FROM users")).isZero();
        assertThat(count("SELECT count(*) FROM wallets")).isZero();
        // Identity values are not rolled back: id 1 was used by the user INSERT that the rollback undid.
        assertThat(authService.createAccount("walletless", "password123")).isEqualTo(2L);
        assertThat(count("SELECT count(*) FROM wallets")).isEqualTo(1);
    }

    @Test
    void concurrentRegistrationsOfOneUsernameCreateExactlyOneAccount() throws Exception {
        List<Callable<String>> registrations = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            registrations.add(() -> authService.register("racer", "password123").username());
        }

        List<Outcome<String>> outcomes = runConcurrently(registrations);

        assertThat(outcomes).filteredOn(Outcome::success).hasSize(1);
        assertThat(outcomes).filteredOn(o -> !o.success()).allMatch(o -> o.errorCode().equals("USERNAME_TAKEN"));
        assertThat(count("SELECT count(*) FROM users")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallets")).isEqualTo(1);
    }
}
