package com.parking.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** Money settings are checked when the application starts: a zero, negative or missing value stops it. */
class MoneyPropertiesTest {

    private static final String PRICE = "parking.reservation.price-cents";
    private static final String MAX_DEPOSIT = "parking.wallet.max-deposit-cents";

    @EnableConfigurationProperties({ ReservationPriceProperties.class, WalletProperties.class })
    static class MoneySettings {
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(MoneySettings.class);

    @Test
    void validValuesBind() {
        runner.withPropertyValues(PRICE + "=1000", MAX_DEPOSIT + "=100000").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(ReservationPriceProperties.class).priceCents()).isEqualTo(1000L);
            assertThat(context.getBean(WalletProperties.class).maxDepositCents()).isEqualTo(100_000L);
        });
    }

    @ParameterizedTest
    @ValueSource(strings = { "0", "-1000" })
    void zeroOrNegativePriceStopsStartup(String price) {
        runner.withPropertyValues(PRICE + "=" + price, MAX_DEPOSIT + "=100000").run(context ->
                assertThat(context).getFailure()
                        .hasStackTraceContaining("parking.reservation")
                        .hasStackTraceContaining("priceCents"));
    }

    @Test
    void missingPriceStopsStartup() {
        runner.withPropertyValues(MAX_DEPOSIT + "=100000").run(context ->
                assertThat(context).getFailure().hasStackTraceContaining("priceCents"));
    }

    @ParameterizedTest
    @ValueSource(strings = { "0", "-1" })
    void zeroOrNegativeDepositLimitStopsStartup(String maxDeposit) {
        runner.withPropertyValues(PRICE + "=1000", MAX_DEPOSIT + "=" + maxDeposit).run(context ->
                assertThat(context).getFailure()
                        .hasStackTraceContaining("parking.wallet")
                        .hasStackTraceContaining("maxDepositCents"));
    }

    @Test
    void missingDepositLimitStopsStartup() {
        runner.withPropertyValues(PRICE + "=1000").run(context ->
                assertThat(context).getFailure().hasStackTraceContaining("maxDepositCents"));
    }
}
