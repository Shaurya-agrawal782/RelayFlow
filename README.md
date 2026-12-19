# RelayFlow

> **Distributed Webhook & DAG Workflow Execution Engine** — Reliable event orchestration built with Fastify, BullMQ, Redis Lua scripting, PostgreSQL (Prisma), and Next.js + React Flow.

**Live Workbench (Vercel):** [https://relayflow-woad.vercel.app](https://relayflow-woad.vercel.app)  
**Live Engine API (Render Free + Supabase + Redis Cloud):** [https://relayflow-api-10eo.onrender.com/health](https://relayflow-api-10eo.onrender.com/health) *(first request after 15m idle wakes Render Free in ~30–60s)*

[![RelayFlow CI](https://github.com/Shaurya-agrawal782/RelayFlow/actions/workflows/ci.yml/badge.svg)](https://github.com/Shaurya-agrawal782/RelayFlow/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)

RelayFlow bridges the reliability gap between raw fire-and-forget webhook queues and heavyweight enterprise orchestrators. It delivers **atomic ingestion idempotency**, **DAG topological execution (`TRIGGER`, `TRANSFORM`, `BRANCH`, `DELAY`, `HTTP`)**, **distributed per-host token-bucket throttling**, **sliding-window circuit breakers**, **partial Dead Letter Queue (DLQ) replay**, and **real-time WebSocket execution waterfalls** in one unified TypeScript monorepo.

![RelayFlow DAG Studio to Live Trace Waterfall Demo](./docs/assets/dag-studio-demo.gif)
*Live production capture on Vercel + Render + Supabase + Redis Cloud: DAG Studio (`orders.ingest`) → Test Trigger (`POST /v1/ingest/orders.ingest`) → real-time 4-step Trace Waterfall → HMAC-SHA256 Attempt Inspector.*

---

## System Architecture

```mermaid
flowchart LR
  Client["Webhook Producer / UI Client"] -->|"POST /v1/ingest/:slug + Idempotency-Key"| API["Fastify API Gateway (apps/api)"]
  UI["Next.js Console & DAG Studio (apps/web)"] <-->|"REST + WS /v1/stream/*"| API

  API -->|"Redis Fast-Path + PG Unique Constraint"| PG[("PostgreSQL 16\nworkflows, runs, attempts,\ndlq_jobs, endpoint_health")]
  API -->|"Enqueue StepJobPayload"| Redis[("Redis 7\nBullMQ + Lua Token Bucket\nCircuit State + Pub/Sub")]

  Redis -->|"Consume + Graceful Drain"| Workers["Stateless BullMQ Worker Pool (apps/worker)\nDagRunner + Reconciler Sweeper"]
  Workers -->|"Persist StepAttempt & EndpointHealth"| PG
  Workers -->|"Publish TraceEvents"| Redis
  Workers -->|"SSRF Shield + HMAC-SHA256 + AbortController"| Targets["External Webhooks / Built-in Mock Sink"]
```

---

## Engineering Guarantees

- **Zero-Duplicate Atomic Ingestion (`Idempotency-Key`):** Redis lookup fast-path (`rf:idem:res:{workflowId}:{key}`) paired with PostgreSQL composite unique constraint `@@unique([workflowId, idempotencyKey])` (`P2002` conflict recovery) and deterministic BullMQ `jobId`s prevent race duplicates under parallel ingestion storms.
- **DAG Validation & Safe Branch/Join Progression:** Authoring enforces **Kahn's algorithm cycle rejection (`400 INVALID_DAG`)** at API save time (`packages/shared/src/dag.ts`). Runtime progression uses atomic Redis Lua state (`completeRelayFlowNode`) and skipped-branch propagation so linear chains, conditional branches, fan-outs, and diamond joins finalize reliably with zero `eval()`.
- **Distributed Redis Lua Token-Bucket Limiter (`tokenBucket.lua`):** Keyed per workflow + destination host (`rf:ratelimit:wf:{workflowId}:{host}`). Exhausted bursts reschedule cleanly via BullMQ `moveToDelayed(...)` + `DelayedError` without burning retry attempts.
- **Per-Host Sliding-Window Circuit Breaker (`CLOSED → OPEN → HALF_OPEN`):** Tracks recent HTTP `5xx` / timeout rates in Redis sorted sets synced to PostgreSQL `endpoint_health`, failing fast while `OPEN` and coordinating a single atomic `SET NX PX` recovery probe when cooldown elapses.
- **Exponential Backoff with Full Jitter & Audit Trace:** Every execution records `StepAttempt` rows (`httpStatus`, `latencyMs`, redacted headers, response snippet, `nextRetryAt`) and schedules randomized Full Jitter retries (`min(cap, base * 2^(attempt-1))`).
- **DLQ Capture & Strict Partial Replay (`POST /v1/dlq/:id/replay`):** Exhausted runs store an execution snapshot in `dead_letter_jobs` and allow payload/header overrides that resume strictly from `failedNodeKey` (`getReachableNodeIds`), never re-executing completed upstream nodes.
- **Defense-in-Depth Security, RBAC & Scoped API Tokens:** Authenticates users via per-user salted `scrypt` password hashing (`POST /v1/auth/register|login`), signed `HS256` JWT sessions (`GET /v1/auth/me`), and **SHA-256 hashed scoped API access tokens** (`rf_tok_*` via `/v1/tokens` with `runs:read`, `ingest:write`, `workflows:write`, `dlq:replay`, `tokens:manage` scopes) enforced by role-based guards (`ADMIN`, `OPERATOR`, `VIEWER` returning `401`/`403`), alongside zero-friction guest demo mode (`DEMO_MODE=true`). Outbound webhooks block private IPv4/IPv6/metadata/DNS-rebinding/redirect SSRF (`redirect: 'manual'`), sign payloads with `X-RelayFlow-Sig: t=<ts>,v1=<hmac_sha256>` (`crypto.timingSafeEqual`), and redact auth headers in logs/traces.
- **Stuck-Run Reconciliation Sweeper:** Distributed Redis NX-locked sweeper detects stale `PENDING`/`RUNNING`/`RETRYING` runs past lease timeout (e.g., after abrupt Redis restarts) and recovers lost DAG frontier steps or finalizes completed runs safely.

---

## Verified `k6` Benchmarks & Resilience Metrics

Measured on local Docker Compose ([`benchmarks/docker-compose.yml`](./benchmarks/docker-compose.yml)) using `grafana/k6:latest`, PostgreSQL 16, and Redis 7 on an **8-core / 12-thread Intel i5-12450H, 7.65 GB RAM (Windows 11)**:

| Benchmark Scenario | Configuration | Observed Result |
| --- | --- | --- |
| **Ingestion Ramp Load** ([`ingest-load.js`](./benchmarks/ingest-load.js)) | `2` Worker containers (`20` concurrency slots), `40` peak VUs | **`4,532` reqs · `181.21 req/s` · `0.00%` fail**<br>`p50 117.46 ms` · `p95 201.39 ms` · `p99 242.40 ms`<br>**`4,138 runs/min` (`8,276 jobs/min`)** |
| **Multi-Worker Scale-Out** | `4` Worker containers (`40` concurrency slots), `40` peak VUs | **`3,786` reqs · `0.00%` fail**<br>**`4,568 runs/min` (`9,137 jobs/min`)** (`+10.4%` drain rate) |
| **Idempotency Storm** ([`idempotency-storm.js`](./benchmarks/idempotency-storm.js)) | `40` concurrent VUs, `1,000` requests on `10` keys | **`1,000` HTTP `202` in `1.9 s` (`519.23 req/s`, `p95 121.97 ms`)**<br>`10` created · `990` deduplicated · **`0` DB duplicates** |
| **Circuit Breaker Recovery** | `failRatePct=100` → `OPEN` → `failRatePct=0` probe | Tripped **`OPEN` in `933 ms`** → recovered **`CLOSED` in `14,561 ms`** |

> **Why `2 → 4` workers scaled `+10.4%` (`8,276 → 9,137 jobs/min`):** All containers (`bench-postgres`, `bench-redis`, `bench-api` acting as both gateway and mock sink, `k6`, and all worker slots) competed on a single 8-core laptop CPU and hit single-Postgres write/WAL contention + single-threaded Redis serialization. Full bottleneck breakdown and horizontal scale-out path: **[`benchmarks/RESULTS.md`](./benchmarks/RESULTS.md)**.

---

## Web Workbench (`apps/web`)

| Route | Capabilities |
| --- | --- |
| **`/` Overview** | Live WebSocket stream status (`WS Live`), real-time throughput/success/queue KPIs, per-host Circuit Breaker cards, recent runs |
| **`/workflows` & `/workflows/[id]`** | Starter templates + React Flow DAG Studio (`TRIGGER`, `HTTP`, `TRANSFORM`, `DELAY`, `BRANCH`), live Kahn cycle guard, node inspector, Test Trigger drawer |
| **`/runs` & `/runs/[runId]`** | Searchable live runs feed + real-time Trace Waterfall (`STEP` + dashed `BACKOFF` spans) and Attempt Inspector (HMAC headers, JSON payloads, responses) |
| **`/dlq` Dead Letter Queue** | Failed run queue with side-by-side Original vs Candidate JSON diff editor and partial replay strictly from `failedNodeKey` |
| **`/simulator` Chaos Simulator** | Live sandbox burst dispatcher (`POST /v1/simulator/burst`), Circuit Breaker state stage transitions, telemetry bars, and clickable activity feed |
| **`/access` Access & Tokens** | Password auth (`scrypt` + `HS256` JWT), 1-click demo role switcher (`ADMIN` / `OPERATOR` / `VIEWER`), live RBAC probe (`401`/`403`), and scoped `rf_tok_*` token manager |

### Workbench Screenshots

| Overview & Endpoint Circuit Health | React Flow DAG Studio (`orders.ingest`) |
| :---: | :---: |
| ![Overview](./docs/assets/overview.png) | ![DAG Studio](./docs/assets/dag-studio.png) |
| **Live Execution Trace Waterfall** | **Chaos Simulator & Circuit Telemetry** |
| ![Trace Waterfall](./docs/assets/trace-waterfall.png) | ![Chaos Simulator](./docs/assets/chaos-simulator.png) |

---

## Monorepo Layout

```text
├── apps/
│   ├── web/        # Next.js 15 App Router console, React Flow DAG Studio, Trace Waterfall & Chaos UI
│   ├── api/        # Fastify 5 API Gateway, Workflow CRUD, Idempotent Ingest, WebSocket Hub, /metrics & Mock Sink
│   └── worker/     # Stateless BullMQ Worker Pool, Lua Token Bucket, Circuit Breaker, Step Executors & Reconciler
├── packages/
│   ├── shared/     # Zod env/DTO schemas, Kahn DAG validator, condition engine, SSRF & HMAC security, redaction
│   └── db/         # Prisma 6 schema, PostgreSQL migrations & deterministic seed script
├── benchmarks/     # Docker Compose scale harness, k6 load/storm scripts & verified RESULTS.md
├── scripts/        # Phase verification, Vitest setup & production smoke test scripts
├── render.yaml     # Production Docker Blueprint (API web service + Worker background service)
└── docker-compose.yml
```

---

## Local Development Setup

**Prerequisites:** Node.js `>= 22`, pnpm `>= 10`, and Docker Desktop.

```bash
# 1. Configure environment variables
cp .env.example .env

# 2. Install workspace dependencies & start PostgreSQL 16 + Redis 7
pnpm install
pnpm infra:up

# 3. Apply database migrations & seed starter workflows
pnpm db:migrate
pnpm db:seed

# 4. Run full stack (Next.js :3000 + Fastify API :4000 + BullMQ Worker)
pnpm dev
```

### Verification & Benchmarks

```bash
# Typecheck, lint, build all workspaces, and run 11 Vitest unit + live integration suites (51 tests)
pnpm build
pnpm typecheck
pnpm lint
pnpm test

# Run full Docker Compose + grafana/k6 multi-worker benchmark suite (requires Docker)
node benchmarks/run-benchmarks.mjs
```

---

## Cloud Production Deployment

RelayFlow splits cleanly across managed free/starter tiers:

1. **PostgreSQL & Redis:** Provision PostgreSQL on **Supabase / Neon** (`DATABASE_URL` — use the IPv4 Session Pooler on Supabase) and a TCP Redis instance on **Redis Cloud / Upstash / Render Key Value** (`REDIS_URL`).
2. **Backend (`apps/api` + `apps/worker`):** Deploy via [`render.yaml`](./render.yaml) for multi-service Starter scaling (`apps/api/Dockerfile` + `apps/worker/Dockerfile`), or via [`render.free.yaml`](./render.free.yaml) / [`apps/api/Dockerfile.free`](./apps/api/Dockerfile.free) (`scripts/start-combined.mjs`) for single-container `$0/mo` Render Free hosting.
3. **Frontend (`apps/web`):** Import the repository on **Vercel** with Root Directory set to `apps/web` ([`apps/web/vercel.json`](./apps/web/vercel.json) builds `@relayflow/shared` automatically) and set `NEXT_PUBLIC_API_URL` + `NEXT_PUBLIC_WS_URL` (`wss://...`).
4. **Post-Deploy Verification:**
   ```bash
   PROD_API_URL=https://<api-url> PROD_WEB_URL=https://<web-url> RELAYFLOW_API_KEY=<key> SMOKE_CHAOS_BURST=true node scripts/smoke-prod.mjs
   ```

---

## Documentation

- Engineering Roadmap (`M01`–`M60`): [plan.md](./plan.md)
- Benchmark Results & Scaling Notes: [benchmarks/RESULTS.md](./benchmarks/RESULTS.md)
- Architecture Specification: [RelayFlow_Project_Specification.pdf](./RelayFlow_Project_Specification.pdf)

