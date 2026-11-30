package com.parking.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import jakarta.validation.constraints.Positive;

/** The largest single deposit in cents ({@code parking.wallet.max-deposit-cents}). Checked at startup: must be > 0. */
@Validated
@ConfigurationProperties("parking.wallet")
public record WalletProperties(@Positive long maxDepositCents) {
}
