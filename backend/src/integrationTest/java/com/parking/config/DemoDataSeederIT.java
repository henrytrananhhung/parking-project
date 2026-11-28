package com.parking.config;

import static java.math.BigDecimal.ZERO;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.concurrent.Callable;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.test.context.ActiveProfiles;

import com.parking.IntegrationTestSupport;
import com.parking.exception.BusinessException;
import com.parking.exception.ErrorCode;

/**
 * The real demo beans ({@code demo} profile on top of the inherited {@code test}), so every call goes through the
 * transactional proxy exactly as at startup. Own Spring context: the runner seeds it once at startup, and the tables
 * are emptied again before each test.
 */
@ActiveProfiles("demo")
class DemoDataSeederIT extends IntegrationTestSupport {

    @Autowired
    DemoAccountService demoAccounts;
    @Autowired
    DemoDataSeeder seeder;
    @Value("${parking.demo.password}")
    String demoPassword;

    @Test
    void concurrentSeedingCreatesEachDemoAccountExactlyOnceAndCompletely() throws Exception {
        // Each call is its own transaction on its own connection, as on separate Cloud Run instances.
        List<Callable<Integer>> instances = List.of(
                () -> demoAccounts.seed(), () -> demoAccounts.seed(), () -> demoAccounts.seed());

        List<Outcome<Integer>> outcomes = runConcurrently(instances);

        assertThat(outcomes).allMatch(Outcome::success);
        assertThat(outcomes.stream().mapToInt(Outcome::value).sum()).isEqualTo(3);
        assertCompleteDemoAccounts();
    }

    @Test
    void seedingAgainIsANoOp() {
        assertThat(demoAccounts.seed()).isEqualTo(3);
        assertThat(demoAccounts.seed()).isZero();
        assertThat(count("SELECT count(*) FROM users")).isEqualTo(3);
    }

    @Test
    void demoAccountsCanLogIn() {
        demoAccounts.seed();

        assertThat(authService.login("demo1", demoPassword).token()).isNotBlank();
    }

    @Test
    void startupRunnerSeedsEveryAccountCompletely() {
        // The startup run's accounts were deleted before this test: only this run can create them.
        assertThat(count("SELECT count(*) FROM users")).isZero();

        seeder.run(new DefaultApplicationArguments());

        assertCompleteDemoAccounts();
    }

    @Test
    void aFailingAccountRollsBackTheWholeSeedingAndReleasesTheLock() {
        // demo3's plate belongs to someone else: demo1 and demo2 are complete when demo3 fails.
        newVehicle(newUser("other", ZERO), "DEMO003");

        assertThatThrownBy(() -> demoAccounts.seed())
                .isInstanceOfSatisfying(BusinessException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.PLATE_TAKEN));

        assertNoDemoAccountData();
        assertThat(jdbc.sql("SELECT pg_try_advisory_xact_lock(?)").param(DemoAccountService.ADVISORY_LOCK_KEY)
                .query(Boolean.class).single()).as("advisory lock free for the next instance").isTrue();
        // Nothing partial is left behind: once the conflict is gone, the next run creates all three.
        jdbc.sql("DELETE FROM vehicles WHERE plate = 'DEMO003'").update();
        assertThat(demoAccounts.seed()).isEqualTo(3);
    }

    @Test
    void aSeedingFailureNeverFailsStartupAndLeavesNoPartialAccount() {
        newVehicle(newUser("other", ZERO), "DEMO003");

        assertThatCode(() -> seeder.run(new DefaultApplicationArguments())).doesNotThrowAnyException();

        assertNoDemoAccountData();
    }

    private void assertCompleteDemoAccounts() {
        assertThat(count("SELECT count(*) FROM users")).isEqualTo(3);
        assertThat(count("SELECT count(*) FROM wallets WHERE balance_cents = 10000")).isEqualTo(3);
        assertThat(count("SELECT count(*) FROM vehicles")).isEqualTo(3);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE type = 'DEPOSIT'")).isEqualTo(3);
    }

    /** Only the conflicting user ("other": user, empty wallet, vehicle DEMO003) remains. */
    private void assertNoDemoAccountData() {
        assertThat(count("SELECT count(*) FROM users WHERE username LIKE 'demo%'")).isZero();
        assertThat(count("SELECT count(*) FROM users")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallets")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM vehicles")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions")).isZero();
    }
}
