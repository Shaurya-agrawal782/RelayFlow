# RelayFlow Load & Resilience Benchmark Results

All metrics below were measured against real containerized services running in Docker Compose ([`benchmarks/docker-compose.yml`](file:///d:/projects/Placement%20project/benchmarks/docker-compose.yml)) using `grafana/k6:latest`, PostgreSQL 16 (`postgres:16-alpine`), and Redis 7 (`redis:7-alpine` with `noeviction`).

- **Recorded at:** `2026-12-17T18:02:19.273Z`
- **Reproduce locally:** `node benchmarks/run-benchmarks.mjs`

---

## Hardware & Environment Specs

| Component | Observed Specification |
| --- | --- |
| **CPU** | 12th Gen Intel(R) Core(TM) i5-12450H (8 cores, 12 logical processors) |
| **Memory** | 7,833 MB (~7.65 GB RAM) |
| **Host OS** | Microsoft Windows 11 Home Single Language |
| **Container Topology** | `bench-postgres` + `bench-redis` + `1× bench-api` (`:4010`) + `2×` or `4× bench-worker` (`WORKER_CONCURRENCY=10`) + `grafana/k6` |

---

## 1. Ingestion Load Ramp & Multi-Worker Throughput (`2` vs `4` Workers)

Script: [`benchmarks/ingest-load.js`](file:///d:/projects/Placement%20project/benchmarks/ingest-load.js) (`5s` ramp to `15` VUs → `15s` at `40` VUs → `5s` ramp to `0` VUs; unique `Idempotency-Key` per request). Each workflow run executes `2` BullMQ jobs (`TRIGGER` → HMAC-signed `HTTP POST` to `/v1/mock-sink/healthy`).

| Metric | `2` Worker Containers (`20` slots) | `4` Worker Containers (`40` slots) |
| --- | --- | --- |
| **Total HTTP Ingest Requests (`k6`)** | `4,532` | `3,786` |
| **Sustained Ingest Rate** | `181.21 req/s` | `151.22 req/s` |
| **Ingest Error Rate (`http_req_failed`)** | `0.00%` | `0.00%` |
| **Ingestion Latency `p50` (`med`)** | `117.46 ms` | `141.85 ms` |
| **Ingestion Latency `p95`** | `201.39 ms` | `240.17 ms` |
| **Ingestion Latency `p99`** | `242.40 ms` | `293.90 ms` |
| **Completed Runs (`SUCCEEDED` in DB)** | `4,532 / 4,532` | `3,786 / 3,786` |
| **End-to-End Drain Window** | `65.710 s` | `49.724 s` |
| **End-to-End Workflow Throughput** | **`4,138 runs/min`** | **`4,568 runs/min`** |
| **End-to-End Step Job Throughput** | **`8,276 jobs/min`** | **`9,137 jobs/min`** |

> **Scaling Analysis:** On a single 8-core host where PostgreSQL, `bench-api` (acting as both Ingestion Gateway and Mock Webhook Sink), `k6`, and all workers compete for the same CPU cores, scaling from `2` to `4` worker containers raised total step-execution drain throughput by **+10.4%** (`8,276 → 9,137 jobs/min`) while increasing concurrent ingestion `p95` latency by `38.78 ms` due to PostgreSQL connection/CPU contention from `40` active worker slots polling and writing `StepAttempt` rows simultaneously.

---

## 2. Concurrency Idempotency Storm (`0` Duplicates Proof)

Script: [`benchmarks/idempotency-storm.js`](file:///d:/projects/Placement%20project/benchmarks/idempotency-storm.js) (`shared-iterations`: `40` concurrent VUs sending `1,000` parallel `POST /v1/ingest/bench-storm` requests sharing `10` fixed `Idempotency-Key` values).

| Metric | Observed Result |
| --- | --- |
| **Total Parallel Requests Sent** | `1,000` (in `1.9 s`) |
| **Throughput** | `519.23 req/s` |
| **HTTP `202` Acceptance / Failure Rate** | `100.00%` accepted / `0.00%` failed |
| **Latency `p50` / `p95` / `p99`** | `67.77 ms` / `121.97 ms` / `329.14 ms` |
| **`k6` `deduplicated: false` Count (`relayflow_storm_created`)** | `10` |
| **`k6` `deduplicated: true` Count (`relayflow_storm_deduplicated`)** | `990` |
| **PostgreSQL `workflow_runs` Rows Created** | **`10`** |
| **Duplicate Workflow Runs Created** | **`0`** |

PostgreSQL's composite unique constraint `(workflow_id, idempotency_key)` paired with the Redis idempotency fast path prevented all `990` duplicate races with zero dropped `202` acknowledgments.

---

## 3. Circuit Breaker Trip & Half-Open Recovery Timing

Workflow: `bench-cb-recovery` (`maxRetries: 0`, targeting `bench-api:4000/v1/mock-sink/chaos?failRatePct=100`, then recovering via `?failRatePct=0`; default `failureCountThreshold = 5`, `failureRateThresholdPct = 50%`, `cooldownMs = 15,000 ms`).

| Phase | Observed State / Timing |
| --- | --- |
| **Trip (`CLOSED → OPEN`)** | Transitioned to **`OPEN`** in **`933 ms`** after consecutive `503` failures |
| **Cooldown & Half-Open Probe (`OPEN → HALF_OPEN → CLOSED`)** | Single probe released cleanly after the `15s` cooldown; PostgreSQL `endpoint_health.circuit_state` returned to **`CLOSED`** in **`14,561 ms`** (`14.56 s` from probe dispatch) |
