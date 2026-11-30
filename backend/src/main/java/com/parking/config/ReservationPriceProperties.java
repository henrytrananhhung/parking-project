package com.parking.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import jakarta.validation.constraints.Positive;

/**
 * The reservation price in cents ({@code parking.reservation.price-cents}). Checked at startup: a zero, negative or
 * missing price stops the application, because {@code WalletRepository.debitIfSufficient} with a negative amount
 * would add money instead of taking it.
 *
 * <p>Only the price: {@code parking.reservation.open-time} and {@code timezone} are read by {@code ReservationWindow}.
 */
@Validated
@ConfigurationProperties("parking.reservation")
public record ReservationPriceProperties(@Positive long priceCents) {
}
