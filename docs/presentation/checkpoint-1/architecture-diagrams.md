# Architecture diagrams

> **State as of 1 Dec 2026; slide numbers are from the 30 Nov deck.** In the final checkpoint-1 deck (1 Dec) the appendix moved: for example A2 is slide 21, B1 slide 24, D2 slide 35, E3 slide 41 and F3 slide 45. The configuration drawn here is the one of 1 Dec (Cloud Run min 1, Cloud SQL `db-custom-2-7680`). Since 2 Dec Cloud SQL is `db-custom-1-3840` ([decision 39](../../design/decisions.md)) and the live Cloud Run minimum was last recorded at 3 (3 Dec 2026); the current values are in [architecture.md, Deployment settings](../../design/architecture.md#deployment-settings). The diagrams are kept as presented.

Supporting diagrams for the presentation, from the simplest picture to the details. They are written in Mermaid, so they render on GitHub and in VS Code (Markdown preview with Mermaid support) and can be edited as text. Facts come from the code and from `docs/design/architecture.md`, `docs/design/decisions.md` and `docs/operations/m3-gcp-setup.md`.

## 1. The business problem (slides 3 and 6)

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

One container serves the Angular app and the REST API. PostgreSQL decides correctness; Redis only coordinates. Each instance also keeps a memory cache of facts that can never change (`ReservationStateCache`): the space ids, vehicle owners and plates (up to 100,000), and, once a date is sold out, all its bookings.

```mermaid
flowchart LR
    Browser["Browser<br/>Angular SPA"] -- "HTTPS / JSON<br/>JWT bearer" --> App
    subgraph App["Cloud Run container (Java 21, Spring Boot)"]
        SPA["Angular static files"]
        API["REST API /api/**<br/>virtual threads"]
        MEM["Memory cache (each instance)<br/>space ids · vehicle owners ·<br/>sold-out day (all 80 bookings)"]
    end
    API -. "facts that never change" .- MEM
    API -- "transactions<br/>(source of truth)" --> PG[("PostgreSQL 17<br/>constraints decide")]
    API -. "coordination only<br/>queue · permits · cache" .-> R[("Redis 7.2")]
```

## 3. Everything on Google Cloud (appendix A2, slide 16)

The whole system in one picture, with the four paths the slide numbers: (1) a user request, (2) a deploy, (3) a load test, (4) admin. Only Cloud Run is public. Cloud SQL and Memorystore have private IPs only and are reached through Direct VPC egress (private ranges) and Private Services Access. The VPC lets nothing in except IAP SSH (firewall rule `parking-allow-iap-ssh`, tcp:22 from 35.235.240.0/20).

```mermaid
flowchart LR
    Users((Users<br/>browser)) -- "1 · HTTPS" --> CR
    subgraph Laptop["My laptop: PowerShell scripts + gcloud"]
        DEP["deploy-cloud-run.ps1"]
        VLT["vm-load-test.ps1"]
        RLT["run-load-test.ps1<br/>audits"]
    end
    subgraph GCP["Project parking-project-demo-2026 · asia-southeast1 (Singapore)"]
        CR["Cloud Run: parking-reservation<br/>public HTTPS · 2 vCPU · 2 GiB · concurrency 200<br/>min 1 · max 10 (min 3 in the benchmark)<br/>runs as parking-run-sa<br/>each instance: own memory cache"]
        CB["Cloud Build<br/>builds the image (Dockerfile)"]
        AR["Artifact Registry<br/>cloud-run-source-deploy"]
        SM["Secret Manager<br/>db-password · jwt-signing-key · redis-password"]
        KMS["Cloud KMS<br/>parking-keyring/password-key"]
        MON["Cloud Logging + Monitoring"]
        subgraph VPC["VPC parking-vpc · subnet parking-run-subnet 10.10.0.0/24 · inbound: IAP SSH only"]
            K6["VM lt-k6 (n2-standard-4)<br/>k6 load generator · only for tests<br/>ephemeral external IP, outbound only"]
            BAS["VM parking-bastion (e2-micro)<br/>no external IP"]
            subgraph PSA["Private Services Access"]
                SQL[("Cloud SQL PostgreSQL 17<br/>db-custom-2-7680 · max_connections 300<br/>private IP · ENCRYPTED_ONLY")]
                MR[("Memorystore Redis 7.2<br/>Basic 1 GB · AUTH · noeviction")]
            end
        end
    end
    CR -- "1 · Direct VPC egress<br/>Cloud SQL Java Connector (TLS)" --> SQL
    CR -- "1 · Direct VPC egress" --> MR
    CR -. "secrets read at instance start" .- SM
    CR -. "encrypt / decrypt password hashes" .- KMS
    CR -. "logs, metrics" .-> MON
    DEP -- "2 · gcloud run deploy --source ." --> CB
    CB -- "2 · image" --> AR
    AR -- "2 · new revision" --> CR
    VLT -- "3 · IAP SSH: start k6, collect results" --> K6
    K6 -- "3 · HTTPS to the public URL" --> CR
    RLT -- "4 · IAP SSH tunnel" --> BAS
    BAS -. "4 · audit SQL, Redis checks" .-> SQL
```

Runtime identity `parking-run-sa`: `cloudsql.client`, `logging.logWriter`, `monitoring.metricWriter`, `secretAccessor` on the three secrets, `cryptoKeyEncrypterDecrypter` on the one key. The bastion and the firewall rule were created by hand (`infra/gcp/setup-foundation.sh`, header); the load-test VM is created and deleted by `infra/load-test/vm-gcp/vm-load-test.ps1` (no service account, OS Login, Shielded VM).

## 4. Two clicks, one space (slide 6; appendix B1, slide 19)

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

## 5. Correctness: the reservation transaction (slide 7; appendix B2, slide 20)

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

## 6. Concurrency: coordination before the transaction (slide 8; appendix C1–C3, slides 24–26)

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
    Note over S: date sold out? Then the next lookup reads this instance's memory (no Redis, no SQL)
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

Details (full sequence diagrams, Redis keys and data structures, PostgreSQL schema, FIFO, cache consistency): [reservation-flow.md](../../design/reservation-flow.md).

## 7. Connection budget (slide 11; appendix E3, slide 36)

Today the regional quota (max 10 instances) limits scaling first; the connection budget would bind at 15 instances. `deploy-cloud-run.ps1` refuses a deploy when `max instances × pool × 2 + 10 > max_connections`.

```mermaid
flowchart LR
    I["10 instances<br/>(max)"] --> X1["× 10 connections<br/>(Hikari pool)"] --> A["100"]
    A --> X2["× 2 while two revisions<br/>overlap during a deploy"] --> B["200"]
    B --> X3["+ 10 admin tools"] --> T["210 ≤ 300<br/>Cloud SQL max_connections"]
```

Observed in the benchmark (`vm-1500-180s-min3`): peak 42 connections (in the opening minute), Cloud SQL CPU 22%.

## 8. Deployment pipeline (slide 11; appendix E2, slide 35)

```mermaid
flowchart LR
    D["deploy-cloud-run.ps1<br/>(from the laptop)"] --> K["Read-only checks<br/>quotas · Redis exists ·<br/>connection budget"]
    K --> T["gradlew test integrationTest<br/>(80 unit + 81 integration)"]
    T --> G["gcloud run deploy --source .<br/>Cloud Build → Artifact Registry"]
    G --> R["New revision (100% traffic)<br/>Flyway migrates on startup"]
    R -. "manual, after the script" .-> S["smoke-test.ps1<br/>live business flow"]
    S -. "problem? (manual)" .-> RB["gcloud run services update-traffic<br/>back to the previous revision"]
```

The script ends after `gcloud run deploy`; the smoke test and any rollback are separate manual steps (README, "Deployment" steps 4–5).

## 9. How the GCP load tests are measured (slide 10; appendix D2, slide 30)

The load generator is k6 on a Compute Engine VM in the same region as Cloud Run.

```mermaid
flowchart LR
    subgraph Laptop["Tester's laptop (PowerShell)"]
        VLT["vm-load-test.ps1<br/>(reuses run-load-test.ps1 settings)"]
    end
    subgraph GCP["Google Cloud · asia-southeast1"]
        subgraph VPC["VPC parking-vpc"]
            VM["VM lt-k6 (n2-standard-4)<br/>k6 v2.4.0 · 4,000 VUs<br/>vm-helper.sh: CPU · memory · TCP"]
            BAS["Bastion VM"]
        end
        CR["Cloud Run"]
        SQL[("Cloud SQL")]
        MR[("Memorystore")]
        MON["Cloud Monitoring"]
    end
    VLT -- "IAP SSH: upload scripts, start k6,<br/>follow, collect results" --> VM
    VM -- "20 s connect phase, then<br/>1,500 req/s for 180 s, public HTTPS URL<br/>70% reserve · 20% board · 10% deposit" --> CR
    CR --> SQL
    CR --> MR
    VLT -- "IAP tunnel: booking-audit.sql" --> BAS
    BAS --> SQL
    VLT -- "REST: per-minute metrics" --> MON
    VLT -.-> REP["NAME.report.txt · diagnostics.txt<br/>capacity.txt · monitoring.txt · audit.txt"]
```

k6 measures latency on the client, network included; Cloud Run's own server-side latency comes from Cloud Monitoring. From the VM the two agree: in the benchmark (`vm-1500-180s-min3`) the client-side booking p95 was 25 ms overall and 13 ms in the steady phase, and Cloud Run's server p95 was 10 ms in the steady minutes. In the opening minute Cloud Run added two instances (3 → 5): server p95 72 ms and p99 496 ms, CPU p99 63%, concurrency p99 125 of 200 per instance, 0 capacity answers. Every k6 threshold passed (exit code 0). The VM's capacity report: CPU peak 53%, memory 17%, 0.01% TCP retransmits, 0 connection failures, so it was not the bottleneck.

## 10. Architecture evolution (appendix F3, slide 40)

```mermaid
flowchart LR
    P1["Phase 1 · 26 Nov<br/>Cloud Run 1 vCPU, max 2<br/>Cloud SQL db-g1-small (50 conn.)<br/>pool 5 · no Redis"] --> M3L["M3 local · 26 Nov<br/>Redis fair lock, permits, cache<br/>best local run 1,223 req/s"]
    M3L --> M3G["M3 on GCP · 27 Nov<br/>Cloud Run 2 vCPU, max 10<br/>Cloud SQL 2 vCPU (300 conn.)<br/>Memorystore · pool 10 · permits 10"]
    M3G --> VMT["Verified from a VM · 29 Nov<br/>k6 on lt-k6 in the same region<br/>1,000-user race passed<br/>1,499.4 req/s for 180 s · every k6 threshold passed"]
```
