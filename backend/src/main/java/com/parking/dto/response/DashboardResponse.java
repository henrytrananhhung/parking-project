package com.parking.dto.response;

import java.time.LocalDate;
import java.util.List;

/**
 * {@code GET /api/spaces}: every space for the target date, plus the reservation window and price (cents, from
 * {@code parking.reservation.price-cents}).
 */
public record DashboardResponse(LocalDate date, boolean open, String opensAt, String timezone, long priceCents,
        List<SpaceStatusResponse> spaces) {
}
