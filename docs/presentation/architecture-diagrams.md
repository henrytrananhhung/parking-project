# Architecture diagrams

Supporting diagrams for the presentation, from the simplest picture to the details. They are written in Mermaid, so they render on GitHub and in VS Code (Markdown preview with Mermaid support) and can be edited as text. Facts come from the code and from `docs/architecture.md`, `docs/decisions.md` and `docs/m3-gcp-setup.md`.

## 1. The business problem

Every evening at 20:00 (Asia/Ho_Chi_Minh), about 1,000 users compete for 80 spaces for the next day. Every rule below must hold during that burst.

```mermaid
flowchart LR
    U["~1,000 users<br/>click at 20:00"] --> B["Backend decides<br/>first come, first served"]
    B --> W["80 winners<br/>$10 each, paid at once"]
    B --> L["~920 clean rejections<br/>no money taken"]
    R1["A space is sold once per day"] -.-> B
    R2["One space per vehicle per day"] -.-> B
    R3["Too little balance means no booking"] -.-> B
```

## 2. High-level architecture (slide 4)

One container serves the Angular app and the REST API. PostgreSQL decides correctness; Redis only coordinates.

```mermaid
flowchart LR
    Browser["Browser<br/>Angular SPA"] -- "HTTPS / JSON<br/>JWT bearer" --> App
    subgraph App["Cloud Run container (Java 21, Spring Boot)"]
        SPA["Angular static files"]
        API["REST API /api/**<br/>virtual threads"]
    end
    API -- "transactions<br/>(source of truth)" --> PG[("PostgreSQL 17<br/>constraints decide")]
    API -. "coordination only<br/>queue · permits · cache" .-> R[("Redis 7.2")]
```

## 3. Google Cloud deployment and network (slide 5)

Only Cloud Run is public. Cloud SQL and Memorystore have private IPs only and are reached through Direct VPC egress (private ranges) and Private Services Access.

```mermaid
flowchart LR
    Users((Users)) -- HTTPS --> CR
    subgraph GCP["Project parking-project-demo-2026 · asia-southeast1"]
        CR["Cloud Run: parking-reservation<br/>2 vCPU · 2 GiB · concurrency 200<br/>min 4 · max 10 (load-test setting)"]
        subgraph VPC["VPC parking-vpc (private IPs only)"]
            SQL[("Cloud SQL PostgreSQL 17<br/>db-custom-2-7680 · max_connections 300<br/>private IP · ENCRYPTED_ONLY")]
            MR[("Memorystore Redis 7.2<br/>Basic 1 GB · AUTH · noeviction")]
            BAS["Bastion VM (e2-micro)<br/>no external IP"]
        end
        SM["Secret Manager<br/>db-password · jwt-signing-key · redis-password"]
        KMS["Cloud KMS<br/>parking-keyring/password-key"]
        CB["Cloud Build + Artifact Registry"]
        MON["Cloud Logging + Monitoring"]
    end
    CR -- "Direct VPC egress<br/>Cloud SQL Java Connector (TLS)" --> SQL
    CR -- "Direct VPC egress" --> MR
    CR -. "secrets as env vars at deploy" .- SM
    CR -. "encrypt / decrypt password hashes" .- KMS
    CB -. "image" .-> CR
    CR -. "logs, metrics" .-> MON
    Admin((Developer)) -- "IAP SSH tunnel" --> BAS
    BAS -. "audit SQL, Redis checks" .-> SQL
```

Runtime identity `parking-run-sa`: `cloudsql.client`, `logging.logWriter`, `monitoring.metricWriter`, `secretAccessor` on the three secrets, `cryptoKeyEncrypterDecrypter` on the one key.

## 4. Two clicks, one space (slide 8)

Why a naive read-then-write is wrong: both requests read "free", both write.

```mermaid
sequenceDiagram
    participant A as Alice
    participant S as Naive backend
    participant B as Bob
    A->>S: reserve space 7 (20:00:00.000)
    B->>S: reserve space 7 (20:00:00.001)
    S->>S: read: space 7 free? yes (for Alice)
    S->>S: read: space 7 free? yes (for Bob)
    S->>S: write booking for Alice
    S->>S: write booking for Bob
    Note over S: space 7 sold twice
```

## 5. Layer 1: the reservation transaction (slide 9)

One transaction in `ReservationBookingService.book()`. The unique constraints pick the winner; the conditional update protects the balance; any failure rolls everything back.

```mermaid
flowchart TD
    T0["BEGIN (READ COMMITTED)"] --> O{"vehicle belongs<br/>to the caller?"}
    O -- no --> E404["404 VEHICLE_NOT_FOUND"]
    O -- yes --> C["INSERT reservation<br/>ON CONFLICT DO NOTHING RETURNING id"]
    C -- "conflict" --> LK{"look up the vehicle's<br/>booking for that date"}
    LK -- "same vehicle, space, user" --> RP["201 replay of the original<br/>(no charge)"]
    LK -- "vehicle holds another space" --> VR["409 VEHICLE_ALREADY_RESERVED"]
    LK -- "otherwise" --> SR["409 SPACE_ALREADY_RESERVED"]
    C -- "inserted" --> P["UPDATE wallets SET balance = balance - 1000<br/>WHERE user_id = ? AND balance_cents >= 1000"]
    P -- "0 rows" --> IB["409 INSUFFICIENT_BALANCE<br/>ROLLBACK frees the space"]
    P -- "1 row" --> LG["INSERT ledger row (RESERVATION)"]
    LG --> CM["COMMIT → 201 Reserved<br/>event handled after commit"]
```

Constraints behind it (Flyway V1, V3): `UNIQUE (space_id, reservation_date)`, `UNIQUE (vehicle_id, reservation_date)`, `CHECK (balance_cents >= 0)`, `UNIQUE (user_id, idempotency_key)` for deposits.

## 6. Layer 2: coordination before the transaction (slide 10)

`ReservationService.reserve()` runs outside any transaction (`propagation = NEVER`), so no database connection is held while waiting for Redis. Every wait is bounded; a timeout answers 503 with `Retry-After: 1`.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant S as ReservationService (any instance)
    participant R as Redis
    participant P as PostgreSQL
    C->>S: POST /api/reservations {spaceId, vehicleId}
    S->>S: booking window open? (no I/O; else 409 RESERVATION_CLOSED)
    S->>R: committed bookings for tomorrow (one hash)
    alt the cache decides
        S-->>C: same answer the transaction would give (0 SQL)
    else not decided
        S->>R: fair lock (date, space): wait ≤ 10 s, lease 20 s
        R-->>S: granted in FIFO order across instances
        S->>R: recheck committed bookings under the lock
        S->>R: global permit (10 total): wait ≤ 3 s, lease 15 s
        S->>P: transaction (diagram 5), pool wait ≤ 3 s
        P-->>S: committed or rolled back
        S->>R: release permit · cache the booking (best effort) · unlock
        S-->>C: 201 / 409 / 503
    end
```

If Redis is unreachable, reservations fail closed with 503 before touching PostgreSQL; deposits, login, vehicles and the board (which falls back to PostgreSQL at most once per second per instance) keep working.

## 7. Connection budget (slide 11)

Scaling is limited by database connections, not CPU. `deploy-cloud-run.ps1` refuses a deploy when `max instances × pool × 2 + 10 > max_connections`.

```mermaid
flowchart LR
    I["10 instances<br/>(max)"] --> X1["× 10 connections<br/>(Hikari pool)"] --> A["100"]
    A --> X2["× 2 while two revisions<br/>overlap during a deploy"] --> B["200"]
    B --> X3["+ 10 admin tools"] --> T["210 ≤ 300<br/>Cloud SQL max_connections"]
```

Observed in the latest stress test (v7): peak 74 connections, Cloud SQL CPU 22%.

## 8. Deployment pipeline (slide 6)

```mermaid
flowchart LR
    D["deploy-cloud-run.ps1<br/>(from the laptop)"] --> K["Read-only checks<br/>quotas · Redis exists ·<br/>connection budget"]
    K --> T["gradlew test integrationTest<br/>(79 unit + 75 integration)"]
    T --> G["gcloud run deploy --source .<br/>Cloud Build → Artifact Registry"]
    G --> R["New revision (100% traffic)<br/>Flyway migrates on startup"]
    R -. "manual, after the script" .-> S["smoke-test.ps1<br/>live business flow"]
    S -. "problem? (manual)" .-> RB["gcloud run services update-traffic<br/>back to the previous revision"]
```

The script ends after `gcloud run deploy`; the smoke test and any rollback are separate manual steps (README, "Deployment" steps 4–5).

## 9. How the GCP load tests are measured (slides 13–14)

```mermaid
flowchart LR
    subgraph Laptop["Tester's laptop (PowerShell)"]
        K6["k6 v2.4.0<br/>2,000 VUs"]
        OBS["observe.ps1<br/>CPU · memory · TCP retransmits"]
    end
    K6 -- "20 s connect phase, then<br/>1,500 req/s for 180 s<br/>70% reserve · 20% board · 10% deposit" --> CR["Cloud Run"]
    CR --> SQL[("Cloud SQL")]
    CR --> MR[("Memorystore")]
    RLT["run-load-test.ps1"] -- "IAP tunnel to the bastion:<br/>booking-audit.sql" --> SQL
    RLT -- "REST: Cloud Monitoring<br/>per minute" --> MON["Cloud Monitoring"]
    OBS -. "AT ITS LIMIT flag<br/>(≥ 90% CPU/memory, ≥ 1% retransmits)" .-> REP["NAME.report.txt<br/>NAME.diagnostics.txt"]
```

k6 measures latency on the client, network included. Cloud Run's own server-side latency comes from Cloud Monitoring. In the latest run, the client-side reserve p95 was 1,252 ms. Server-side p95 was 10–24 ms in the two steady minutes (p99 ≤ 63 ms) but 1,164 ms in the opening minute, when the burst hit the 4 warm instances. The laptop's link ran at 247 Mbit/s with 11% TCP retransmits (1.5% in the best run), and 1,265 requests hit k6's 30-second timeout.

## 10. Architecture evolution (slide 7)

```mermaid
flowchart LR
    P1["Phase 1 · 26 Nov<br/>Cloud Run 1 vCPU, max 2<br/>Cloud SQL db-g1-small (50 conn.)<br/>pool 5 · no Redis"] --> M3L["M3 local · 26 Nov<br/>Redis fair lock, permits, cache<br/>best local run 1,223 req/s"]
    M3L --> M3G["M3 on GCP · 27 Nov<br/>Cloud Run 2 vCPU, max 10<br/>Cloud SQL 2 vCPU (300 conn.)<br/>Memorystore · pool 10 · permits 10"]
```
