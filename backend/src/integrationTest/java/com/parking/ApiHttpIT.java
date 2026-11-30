package com.parking;

import static java.util.stream.Collectors.counting;
import static java.util.stream.Collectors.groupingBy;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.IntStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

import io.micrometer.core.instrument.MeterRegistry;

/**
 * Real HTTP through the security filter chain: the status codes, error codes and headers that clients use to
 * decide whether (and how) to retry.
 */
class ApiHttpIT extends IntegrationTestSupport {

    private static final ParameterizedTypeReference<Map<String, Object>> JSON = new ParameterizedTypeReference<>() {
    };
    private static final ParameterizedTypeReference<List<Map<String, Object>>> JSON_LIST =
            new ParameterizedTypeReference<>() {
            };

    private record Driver(String token, Object vehicleId) {
    }

    @Value("${local.server.port}")
    int port;
    @Autowired
    MeterRegistry meters;

    private RestClient http;

    @BeforeEach
    void httpClient() {
        http = RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .defaultStatusHandler(status -> true, (request, response) -> {
                    // Never throw: each test asserts the status itself.
                })
                .build();
    }

    @Test
    void apiWithoutATokenIs401() {
        assertThat(get("/api/wallet", null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void depositRetriedWithTheSameKeyIsAppliedOnce() {
        String token = register("saver");
        String key = UUID.randomUUID().toString();

        ResponseEntity<Map<String, Object>> first = deposit(token, 15, key);
        ResponseEntity<Map<String, Object>> retry = deposit(token, 15, key);

        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(retry.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(retry.getBody()).containsEntry("balanceCents", 1500);
        assertThat(balanceOf(token)).isEqualTo(1500);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = "not-a-uuid")
    void depositWithoutAValidKeyIs400AndDoesNotEchoTheValue(String key) {
        String token = register("keyless");

        ResponseEntity<Map<String, Object>> response = deposit(token, 15, key);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody()).containsEntry("code", "IDEMPOTENCY_KEY_INVALID");
        assertThat(response.getBody().toString()).doesNotContain("not-a-uuid");
        assertThat(balanceOf(token)).isZero();
    }

    @Test
    void depositKeyReusedForAnotherAmountIs422() {
        String token = register("reuser");
        String key = UUID.randomUUID().toString();
        deposit(token, 15, key);

        ResponseEntity<Map<String, Object>> reused = deposit(token, 20, key);

        assertThat(reused.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(reused.getBody()).containsEntry("code", "IDEMPOTENCY_KEY_REUSED");
        assertThat(balanceOf(token)).isEqualTo(1500);
    }

    @Test
    void reservationRetriedOverHttpGetsTheSame201AndOneCharge() {
        Driver driver = driverWithTenDollars("retrier", "51F12345");

        ResponseEntity<Map<String, Object>> first = reserve(driver, 5);
        ResponseEntity<Map<String, Object>> retry = reserve(driver, 5);

        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(retry.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(retry.getBody()).isEqualTo(first.getBody());
        assertThat(balanceOf(driver.token())).isZero();
    }

    @Test
    void takenSpaceIs409WithItsCode() {
        reserve(driverWithTenDollars("alice", "ALICE01"), 5);
        Driver bob = driverWithTenDollars("bob", "BOB0001");

        ResponseEntity<Map<String, Object>> response = reserve(bob, 5);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).containsEntry("code", "SPACE_ALREADY_RESERVED");
        assertThat(balanceOf(bob.token())).isEqualTo(1000);
    }

    /**
     * The 8 PM race for one space through the whole stack: authenticated requests, security filters, Redis lock,
     * PostgreSQL. Which user wins is not asserted: simultaneous requests have no defined order (the FIFO order is
     * tested in ConcurrencyControlIT and ReservationCoordinationIT). Larger scale and latency belong to k6.
     */
    @Test
    void hundredUsersRacingForOneSpaceOverHttp_one201TheRest409AndOnlyTheWinnerPays() throws Exception {
        int users = 100;
        int space = 7;
        List<Driver> drivers = new ArrayList<>();
        List<Callable<ResponseEntity<Map<String, Object>>>> requests = new ArrayList<>();
        for (int i = 0; i < users; i++) {
            Driver driver = driverWithTenDollars("racer" + i, "RACER%03d".formatted(i));
            drivers.add(driver);
            requests.add(() -> reserve(driver, space));
        }
        long lockGrantsBefore = spaceLockGrants();

        List<ResponseEntity<Map<String, Object>>> responses = runConcurrently(requests).stream()
                .map(Outcome::value)
                .toList();

        // Many requests waited in the space's queue: the race happened on the server, not one request at a time.
        assertThat(spaceLockGrants() - lockGrantsBefore).as("requests granted the space lock").isGreaterThan(1);
        // One winner, everyone else 409: no 503 (lock or permit timeout, pool exhaustion), no 500.
        assertThat(responses.stream().collect(groupingBy(r -> r.getStatusCode().value(), counting())))
                .containsExactlyInAnyOrderEntriesOf(Map.of(201, 1L, 409, users - 1L));
        assertThat(responses).filteredOn(r -> r.getStatusCode().value() == 409)
                .extracting(r -> r.getBody().get("code")).containsOnly("SPACE_ALREADY_RESERVED");
        int winner = IntStream.range(0, users)
                .filter(i -> responses.get(i).getStatusCode().value() == 201)
                .findFirst().getAsInt();
        assertThat(responses.get(winner).getBody()).containsEntry("spaceId", space);
        assertThat(jdbc.sql("SELECT vehicle_id FROM reservations").query(Long.class).list())
                .as("one reservation in total: the winner's")
                .containsExactly(((Number) drivers.get(winner).vehicleId()).longValue());
        assertThat(drivers.stream().map(d -> balanceOf(d.token())).toList()).as("balances in cents")
                .isEqualTo(IntStream.range(0, users).mapToObj(i -> i == winner ? 0L : 1000L).toList());
    }

    @Test
    void invalidReservationRequestIs400ValidationFailed() {
        String token = register("sloppy");

        ResponseEntity<Map<String, Object>> response = post("/api/reservations", token, Map.of(), null);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody()).containsEntry("code", "VALIDATION_FAILED");
    }

    /** The JSON contract clients depend on: field names (and a few values) of every response body. */
    @Test
    @SuppressWarnings("unchecked")
    void responseBodiesKeepTheirJsonShape() {
        Map<String, Object> credentials = Map.of("username", "shape", "password", "password123");
        Map<String, Object> registered = post("/api/auth/register", null, credentials, null).getBody();
        assertThat(registered).containsOnlyKeys("token", "username").containsEntry("username", "shape");
        assertThat(post("/api/auth/login", null, credentials, null).getBody()).containsOnlyKeys("token", "username");
        String token = (String) registered.get("token");

        assertThat(deposit(token, 10, UUID.randomUUID().toString()).getBody()).containsOnlyKeys("balanceCents");
        assertThat(get("/api/wallet", token).getBody()).containsOnlyKeys("balanceCents").containsEntry("balanceCents", 1000);

        Map<String, Object> vehicle = post("/api/vehicles", token, Map.of("plate", "SHAPE01"), null).getBody();
        assertThat(vehicle).containsOnlyKeys("id", "plate").containsEntry("plate", "SHAPE01");
        assertThat(getList("/api/vehicles", token)).singleElement()
                .satisfies(v -> assertThat(v).containsOnlyKeys("id", "plate"));

        Map<String, Object> reservation = reserve(new Driver(token, vehicle.get("id")), 9).getBody();
        assertThat(reservation).containsOnlyKeys("id", "spaceId", "date", "plate", "priceCents")
                .containsEntry("spaceId", 9).containsEntry("plate", "SHAPE01").containsEntry("priceCents", 1000);
        assertThat(getList("/api/reservations/me", token)).singleElement()
                .satisfies(r -> assertThat(r).containsOnlyKeys("id", "spaceId", "date", "plate", "priceCents"));

        Map<String, Object> board = get("/api/spaces", token).getBody();
        assertThat(board).containsOnlyKeys("date", "open", "opensAt", "timezone", "priceCents", "spaces")
                .containsEntry("date", reservation.get("date")).containsEntry("open", true)
                .containsEntry("priceCents", 1000);
        List<Map<String, Object>> spaces = (List<Map<String, Object>>) board.get("spaces");
        assertThat(spaces).hasSize(80)
                .allSatisfy(s -> assertThat(s).containsOnlyKeys("id", "reserved", "plateSuffix", "mine"));
        assertThat(spaces.get(8)).containsEntry("id", 9).containsEntry("reserved", true)
                .containsEntry("plateSuffix", "E01").containsEntry("mine", true);
        assertThat(spaces.get(0)).containsEntry("id", 1).containsEntry("reserved", false)
                .containsEntry("plateSuffix", null).containsEntry("mine", false);
    }

    @Test
    void businessErrorsKeepTheirProblemDetailShape() {
        String token = register("problem");

        ResponseEntity<Map<String, Object>> response = post("/api/vehicles", token, Map.of("plate", "!"), null);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody()).containsKeys("title", "status", "detail", "code")
                .containsEntry("code", "INVALID_PLATE").containsEntry("title", "INVALID_PLATE")
                .containsEntry("status", 400);
    }

    @Test
    void insufficientBalanceIs409WithAGenericMessageAndChargesNothing() {
        String token = register("short");
        deposit(token, 5, UUID.randomUUID().toString());
        Driver driver = new Driver(token, post("/api/vehicles", token, Map.of("plate", "SHORT01"), null).getBody().get("id"));

        ResponseEntity<Map<String, Object>> response = reserve(driver, 12);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).containsEntry("code", "INSUFFICIENT_BALANCE")
                .containsEntry("detail", "Insufficient balance.");
        assertThat(balanceOf(token)).isEqualTo(500L);
    }

    private List<Map<String, Object>> getList(String path, String token) {
        return http.get().uri(path).headers(headers -> headers.setBearerAuth(token)).retrieve().body(JSON_LIST);
    }

    private String register(String username) {
        ResponseEntity<Map<String, Object>> response =
                post("/api/auth/register", null, Map.of("username", username, "password", "password123"), null);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return (String) response.getBody().get("token");
    }

    private Driver driverWithTenDollars(String username, String plate) {
        String token = register(username);
        deposit(token, 10, UUID.randomUUID().toString());
        return new Driver(token, post("/api/vehicles", token, Map.of("plate", plate), null).getBody().get("id"));
    }

    private ResponseEntity<Map<String, Object>> deposit(String token, int dollars, String idempotencyKey) {
        return post("/api/wallet/deposits", token, Map.of("amount", dollars), idempotencyKey);
    }

    private ResponseEntity<Map<String, Object>> reserve(Driver driver, int spaceId) {
        return post("/api/reservations", driver.token(), Map.of("spaceId", spaceId, "vehicleId", driver.vehicleId()), null);
    }

    private long balanceOf(String token) {
        return ((Number) get("/api/wallet", token).getBody().get("balanceCents")).longValue();
    }

    private long spaceLockGrants() {
        return meters.timer("parking.space_lock.wait", "outcome", "acquired").count();
    }

    private ResponseEntity<Map<String, Object>> post(String path, String token, Object body, String idempotencyKey) {
        return http.post().uri(path)
                .headers(headers -> {
                    if (token != null) {
                        headers.setBearerAuth(token);
                    }
                    if (idempotencyKey != null) {
                        headers.set("Idempotency-Key", idempotencyKey);
                    }
                })
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .toEntity(JSON);
    }

    private ResponseEntity<Map<String, Object>> get(String path, String token) {
        return http.get().uri(path)
                .headers(headers -> {
                    if (token != null) {
                        headers.setBearerAuth(token);
                    }
                })
                .retrieve()
                .toEntity(JSON);
    }
}
