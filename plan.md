# RelayFlow — Modular Execution Plan (`plan.md`)

> **Project:** RelayFlow — Distributed Webhook & DAG Workflow Execution Engine  
> **Reference Spec:** [RelayFlow_Project_Specification.pdf](./RelayFlow_Project_Specification.pdf)  
> **Total Scope:** 10 Phases · 60 Atomic Engineering Modules (`M01`–`M60`)  
> **Execution Rule:** Build strictly phase-by-phase. Never start the next phase until the current phase passes **Build → Automated Tests → Manual/Live Verification → Clean Git Commit & Push**.

---

## Workflow Protocol (Per Module & Per Phase)

1. **Build:** Implement only the active module cleanly in strict TypeScript (no scratch/debug scripts left in repo root).
2. **Test:** Write and run unit/integration tests alongside the module.
3. **Verify:** Confirm typecheck (`tsc --noEmit`), lint, tests, and runtime behavior pass with zero skipped assertions.
4. **Commit & Push:** Commit at the end of every module or phase gate using Conventional Commits (`feat(...)`, `test(...)`, `chore(...)`) and push to GitHub.

---

## Progress Tracker

| Phase | Title | Modules | Status | Gate Commit Tag |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Repository, Monorepo & Local Infrastructure | `M01`–`M06` (6) | `[x] Done` | `chore(setup): initialize monorepo & docker infra` |
| **Phase 1** | PostgreSQL Schema, Migrations & Seeding | `M07`–`M12` (6) | `[ ] Pending` | `feat(db): add prisma schema, migrations & seed` |
| **Phase 2** | Core Algorithms & Security Primitives | `M13`–`M19` (7) | `[ ] Pending` | `feat(core): add dag engine, jitter, ssrf & hmac` |
| **Phase 3** | Fastify API Gateway, CRUD & Ingestion | `M20`–`M26` (7) | `[ ] Pending` | `feat(api): add workflow crud, ingestion & mock sink` |
| **Phase 4** | Distributed Worker Pool & Resilience Engine | `M27`–`M34` (8) | `[ ] Pending` | `feat(worker): add dag runner, rate limiter, cb & dlq` |
| **Phase 5** | Real-Time Telemetry, WebSockets & Chaos API | `M35`–`M39` (5) | `[ ] Pending` | `feat(telemetry): add pubsub ws stream & metrics` |
| **Phase 6** | Next.js Frontend Shell & Visual DAG Studio | `M40`–`M46` (7) | `[ ] Pending` | `feat(web): add dashboard & react flow dag studio` |
| **Phase 7** | Live Trace Waterfall, DLQ Console & Chaos UI | `M47`–`M52` (6) | `[ ] Pending` | `feat(ui): add waterfall, dlq replay & chaos demo` |
| **Phase 8** | Reconciliation, `k6` Load Tests & Hardening | `M53`–`M56` (4) | `[ ] Pending` | `perf(bench): add sweeper & verified k6 benchmarks` |
| **Phase 9** | GitHub CI/CD, Docs & Production Deployment | `M57`–`M60` (4) | `[ ] Pending` | `chore(release): ci/cd, readme & live deployment` |

---

## Phase 0: Repository, Monorepo & Local Infrastructure (`M01`–`M06`)

- [x] **`M01` — Git & Workspace Root Setup**  
  Initialize Git repository, configure `.gitignore` (ignore `node_modules`, `.env`, `dist`, `.next`, coverage), root `package.json`, `pnpm-workspace.yaml`, and strict `tsconfig.base.json`.
- [x] **`M02` — Monorepo Package Scaffolding**  
  Create `apps/web`, `apps/api`, `apps/worker`, `packages/shared`, and `packages/db` skeletons with shared ESLint, Prettier, and Vitest configurations.
- [x] **`M03` — Local Docker Infrastructure (`docker-compose.yml`)**  
  Configure PostgreSQL 16 (with persistent volume + healthcheck) and Redis 7 (with `--appendonly yes` and `--maxmemory-policy noeviction` for BullMQ safety).
- [x] **`M04` — Zod Environment Validator & `.env.example`**  
  Build fail-fast environment config parser (`DATABASE_URL`, `REDIS_URL`, `API_PORT`, `HMAC_MASTER_SECRET`, `DEMO_MODE`) in `packages/shared`.
- [x] **`M05` — Shared Domain Types & Zod Schemas**  
  Define strict TypeScript & Zod schemas for `Workflow`, `NodeType` (`HTTP | TRANSFORM | DELAY | BRANCH`), `Edge`, `RunStatus`, `AttemptStatus`, and `TraceEvent`.
- [x] **`M06` — Phase 0 Smoke Verification**  
  Start containers via `docker compose up -d`, verify Postgres & Redis connectivity, and confirm `pnpm typecheck` passes cleanly.

> **Phase 0 Gate:** `docker compose ps` healthy + `pnpm -r typecheck` green → **Git Commit & Push**.

---

## Phase 1: PostgreSQL Schema, Migrations & Seeding (`M07`–`M12`)

- [ ] **`M07` — Prisma Client Package (`packages/db`)**  
  Initialize Prisma ORM with PostgreSQL datasource, singleton client export, and clean disconnect helpers.
- [ ] **`M08` — Workflow Authoring Models**  
  Define `Workflow`, `WorkflowNode`, and `WorkflowEdge` models with foreign keys, cascading deletes, and JSON config fields.
- [ ] **`M09` — Execution & Idempotency Models**  
  Define `WorkflowRun` (with `@@unique([workflowId, idempotencyKey])` and status/createdAt indexes) and `StepAttempt` (attempt number, latency ms, HTTP status, error payload).
- [ ] **`M10` — Resilience & DLQ Models**  
  Define `EndpointHealth` (`targetHost` PK, `circuitState`, `failureCount`, `openedUntil`) and `DeadLetterJob` (`runId`, `failedNodeId`, `snapshotJson`, `replayCount`).
- [ ] **`M11` — Initial Migration & Deterministic Seed (`prisma/seed.ts`)**  
  Generate SQL migration and seed 2 realistic demo workflows (e.g., *Order Fulfillment Pipeline* & *Chaos Stress Pipeline*).
- [ ] **`M12` — Database Integration Tests**  
  Write Vitest tests against Docker Postgres verifying foreign keys, seed idempotency, and that duplicate `(workflowId, idempotencyKey)` inserts throw a unique constraint error (`P2002`).

> **Phase 1 Gate:** `prisma migrate dev` + `prisma db seed` + DB Vitest tests pass → **Git Commit & Push**.

---

## Phase 2: Core Algorithms & Security Primitives (`M13`–`M19`)

- [ ] **`M13` — DAG Cycle Validator (Kahn's Algorithm)**  
  Implement `validateWorkflowDag(nodes, edges)` in `O(V + E)` using BFS in-degree ordering; detect cycles, self-loops, disconnected invalid triggers, and missing node references.
- [ ] **`M14` — Topological Execution Planner**  
  Implement helper to extract entry/root nodes and compute eligible downstream child nodes after any node completes.
- [ ] **`M15` — Safe Conditional Edge Evaluator**  
  Build a sandboxed expression evaluator (no `eval()` / `new Function()`) supporting operators (`==`, `!=`, `>`, `<`, `contains`) against step output/payload paths (e.g., `response.status == 200`).
- [ ] **`M16` — Exponential Backoff with Full Jitter**  
  Implement deterministic/testable `computeBackoffDelay(attempt, baseMs, capMs)` using `random(0, min(capMs, baseMs * 2^attempt))`.
- [ ] **`M17` — SSRF URL & IP Blocklist Guard**  
  Implement `assertSafeWebhookUrl(url)` resolving DNS and rejecting loopback (`127.0.0.0/8`, `::1`), RFC1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local/cloud metadata (`169.254.169.254`), and self-ingestion loops.
- [ ] **`M18` — HMAC-SHA256 Signer & Constant-Time Verifier**  
  Implement `signWebhookPayload(secret, timestamp, body)` returning `t=...,v1=...` and `verifyWebhookSignature(...)` using `crypto.timingSafeEqual` + 5-minute replay tolerance.
- [ ] **`M19` — Phase 2 Unit Test Suite**  
  Add comprehensive Vitest tests covering valid diamond DAGs, 2-node/3-node cycles, condition branching, jitter bounds, SSRF IP bypass vectors, and tampered HMAC signatures.

> **Phase 2 Gate:** All Phase 2 Vitest unit tests 100% green → **Git Commit & Push**.

---

## Phase 3: Fastify API Gateway, Workflow CRUD & Ingestion Engine (`M20`–`M26`)

- [ ] **`M20` — Fastify App Bootstrap & Observability Middleware**  
  Configure Fastify in `apps/api` with Pino structured JSON logging, request ID correlation, Zod validation error formatting, CORS, and `/health` check (DB + Redis).
- [ ] **`M21` — Workspace / API Key Auth & Demo Sandbox Guard**  
  Implement API key verification middleware plus an explicit sandbox demo workspace mode for zero-login recruiter trials.
- [ ] **`M22` — Workflow Authoring CRUD Endpoints**  
  Build `POST /v1/workflows`, `GET /v1/workflows`, `GET /v1/workflows/:id`, `PATCH /v1/workflows/:id`, and `DELETE /v1/workflows/:id`, running Kahn DAG validation + SSRF validation before persisting.
- [ ] **`M23` — BullMQ Queue Producer & Connection Manager**  
  Configure shared BullMQ queue (`relayflow-steps`) over Redis with clean retry/removal policies and queue inspection utilities.
- [ ] **`M24` — High-Throughput Atomic Ingestion (`POST /v1/ingest/:slug`)**  
  Validate incoming payload with Zod, enforce atomic `Idempotency-Key` deduplication (Redis `SET NX EX` fast path + Postgres unique constraint fallback), persist `WorkflowRun`, enqueue root steps, and return `202 Accepted` (`runId`).
- [ ] **`M25` — Built-in Mock Webhook Receiver (`POST /v1/mock-sink/:scenario`)**  
  Add a configurable internal sink endpoint (supports artificial latency `ms`, probabilistic `500`/`429` error injection, and HMAC signature verification) for safe testing & chaos simulation.
- [ ] **`M26` — Phase 3 API & Concurrency Integration Tests**  
  Use `Supertest` / Fastify `inject()` to test workflow validation errors, `202` ingestion, and a **50-parallel-request identical `Idempotency-Key` storm** proving exactly 1 `WorkflowRun` is created.

> **Phase 3 Gate:** All API & parallel idempotency integration tests pass → **Git Commit & Push**.

---

## Phase 4: Distributed Worker Pool & Resilience Engine (`M27`–`M34`)

- [ ] **`M27` — Stateless BullMQ Worker Bootstrap (`apps/worker`)**  
  Create multi-concurrency worker process with graceful `SIGINT`/`SIGTERM` draining so active HTTP requests finish cleanly before shutdown.
- [ ] **`M28` — Atomic Redis Lua Token-Bucket Rate Limiter**  
  Write `tokenBucket.lua` and TypeScript wrapper keyed per destination host/workflow; when tokens are exhausted, reschedule job cleanly with computed delay without counting it as a failure.
- [ ] **`M29` — Circuit Breaker State Machine (`CLOSED → OPEN → HALF-OPEN`)**  
  Implement per-host sliding failure window in Redis synced with PostgreSQL `endpoint_health`; fail fast or defer when `OPEN`, probe single request after cooldown in `HALF-OPEN`, and reset on probe success.
- [ ] **`M30` — Node Step Executors (`HTTP`, `TRANSFORM`, `DELAY`, `BRANCH`)**  
  Implement modular step runners: `HTTP` (SSRF check + HMAC signature + AbortController timeout), `TRANSFORM` (JSON payload mapping), `DELAY` (delayed BullMQ job), and `BRANCH` (condition routing).
- [ ] **`M31` — Retry Scheduler & Attempt Recorder**  
  Record every `StepAttempt` (`latencyMs`, `httpStatus`, `responseSnippet`, `errorMessage`) in Postgres; on retryable failure (`5xx`, `429`, network timeout), compute Full Jitter backoff and schedule next attempt.
- [ ] **`M32` — Topological DAG Step Progression**  
  On step completion, evaluate outgoing edges from current node and enqueue eligible child steps; safely handle fan-out branches and mark `WorkflowRun` `SUCCEEDED` once all active branches complete.
- [ ] **`M33` — Dead Letter Queue (DLQ) Capture & Partial Replay**  
  On retry exhaustion, mark run `DEAD_LETTER`, store execution snapshot in `dead_letter_jobs`, and build `POST /v1/dlq/:id/replay` (allowing optional payload/header override and resuming strictly from the failed node!).
- [ ] **`M34` — Phase 4 End-to-End Worker Integration Tests**  
  Verify against live Postgres, Redis, and Mock Sink: rate limiting under burst, backoff retries recovering from transient 500s, circuit breaker tripping & half-open recovery, DAG branching, and DLQ partial replay.

> **Phase 4 Gate:** Full Worker & Resilience test suite passes → **Git Commit & Push**.

---

## Phase 5: Real-Time Telemetry, WebSockets & Chaos API (`M35`–`M39`)

- [ ] **`M35` — Redis Pub/Sub Telemetry Publisher**  
  Emit structured JSON trace events from `apps/worker` on every run/step state transition (`QUEUED`, `RUNNING`, `RATE_LIMITED`, `RETRY_SCHEDULED`, `CIRCUIT_OPEN`, `SUCCEEDED`, `DEAD_LETTER`).
- [ ] **`M36` — WebSocket Live Streaming Gateway**  
  Add `@fastify/websocket` route (`WS /v1/stream/runs/:runId` and `WS /v1/stream/live`) subscribing to Redis Pub/Sub and streaming real-time events to connected dashboards.
- [ ] **`M37` — Trace Waterfall & DLQ Query Endpoints**  
  Build `GET /v1/runs`, `GET /v1/runs/:runId/trace` (returns hierarchical step timeline + attempts), `GET /v1/dlq`, and `GET /v1/endpoints/health`.
- [ ] **`M38` — Prometheus `/metrics` Endpoint**  
  Expose live counters & gauges (`relayflow_jobs_ingested_total`, `relayflow_step_duration_ms`, `relayflow_queue_depth`, `relayflow_circuit_state`).
- [ ] **`M39` — Chaos / Burst Simulator Endpoint (`POST /v1/simulator/burst`)**  
  Build guarded burst trigger (caps max events per request e.g. `<= 500`, targets internal mock sink modes with configurable failure % and latency ms) + WebSocket/Trace Vitest checks.

> **Phase 5 Gate:** Live WebSocket stream, `/metrics`, & Chaos endpoint verified → **Git Commit & Push**.

---

## Phase 6: Next.js Frontend Shell & Visual DAG Workflow Studio (`M40`–`M46`)

- [ ] **`M40` — Next.js App Router & Design System Setup (`apps/web`)**  
  Implement the **Swiss Hairline / Precision Workbench** design system ([DESIGN.md](./DESIGN.md) — Crisp Daylight default + Matte Obsidian toggle, zero gradients/neon/emojis, `tabular-nums` monospace telemetry), shared Zod API client, and WebSocket hook (`useLiveStream`).
- [ ] **`M41` — Workspace Navigation & Overview Dashboard**  
  Build responsive sidebar layout + Overview page showing live throughput, active queue depth, success rate, and endpoint circuit breaker status pills.
- [ ] **`M42` — React Flow Visual DAG Canvas**  
  Implement interactive node-based workflow editor with custom node cards (`Trigger`, `HTTP Webhook`, `Transform`, `Delay`, `Condition Branch`), animated edges, and minimap.
- [ ] **`M43` — Client-Side Cycle Guard & Node Config Inspector**  
  Prevent cyclic connections live on canvas using shared Kahn validator (`M13`) with clear toast feedback; build right-hand drawer to edit node URL, method, headers, rate limit RPS, retry policy, & edge conditions.
- [ ] **`M44` — Save, Publish & Manual Trigger Drawer**  
  Wire Studio to `POST/PATCH /v1/workflows` and add a *"Test Trigger"* JSON payload drawer that generates an `Idempotency-Key`, triggers `POST /v1/ingest/:slug`, and jumps straight to the live trace.
- [ ] **`M45` — Workflow List & Templates Gallery**  
  Display saved workflows, toggle active/paused status, and provide 1-click starter templates (*Payment Webhook Fan-out*, *Rate-Limited CRM Sync*, *Resilient Retry Demo*).
- [ ] **`M46` — Phase 6 Build & Static Verification**  
  Run `next build`, `tsc --noEmit`, ESLint, and verify creating/saving/triggering a DAG workflow cleanly in browser.

> **Phase 6 Gate:** Clean Next.js production build + Studio workflow E2E check → **Git Commit & Push**.

---

## Phase 7: Live Trace Waterfall, DLQ Replay Console & Chaos UI (`M47`–`M52`)

- [ ] **`M47` — Live Runs Table & Filter Bar**  
  Build searchable runs table with status pills (`RUNNING`, `RETRYING`, `SUCCEEDED`, `DEAD_LETTER`), workflow filter, and live WebSocket row updates.
- [ ] **`M48` — Real-Time Execution Trace Waterfall**  
  Render horizontal timeline/waterfall bars for each DAG step showing queue wait time, HTTP execution duration, retry gaps, and status transitions streaming live.
- [ ] **`M49` — Step Attempt Inspector Drawer**  
  Click any bar in the waterfall to inspect exact attempt details: outgoing headers (`X-RelayFlow-Sig`), JSON payload, HTTP status code, response body, latency, and backoff countdown.
- [ ] **`M50` — Dead Letter Queue (DLQ) Inspector & 1-Click Replay UI**  
  Build dedicated DLQ console listing failed runs with error root-cause, editable JSON payload/header modal, and **Replay from Failed Step** action button.
- [ ] **`M51` — Zero-Login "Chaos & Load Simulator" Playground**  
  Build flagship interactive simulator screen: configure Burst Size (`50–500`), Failure Injection (`0%–80%`), Latency (`0–1500ms`), and Rate Limit (`RPS`), click **"Launch Chaos Burst"**, and watch real-time queue drain, rate throttling, circuit breaker `CLOSED → OPEN → HALF-OPEN`, and DLQ recovery on one screen!
- [ ] **`M52` — Full-Stack Browser E2E Verification**  
  Verify the complete user journey end-to-end in a real browser (Studio edit → Trigger run → Live waterfall → Chaos burst → Circuit trip → DLQ replay).

> **Phase 7 Gate:** Complete full-stack browser E2E verification passes → **Git Commit & Push**.

---

## Phase 8: Reconciliation, `k6` Load Tests & Security Hardening (`M53`–`M56`)

- [ ] **`M53` — Stuck-Run Reconciliation Sweeper**  
  Add periodic background sweeper in `apps/worker` that detects runs/steps stuck in `RUNNING`/`PENDING` past lease timeout (e.g., after an abrupt Redis restart) and safely re-enqueues them.
- [ ] **`M54` — `k6` Load & Concurrency Benchmark Scripts**  
  Write `benchmarks/ingest-load.js` (ramp up concurrent VUs) and `benchmarks/idempotency-storm.js` (concurrent duplicate keys) and run against multi-worker Docker Compose (`2` vs `4` workers).
- [ ] **`M55` — Security & Production Hardening Pass**  
  Audit SSRF edge cases, secret masking in logs/API responses, payload size limits, WebSocket heartbeat/cleanup, and graceful worker shutdown under active load.
- [ ] **`M56` — Record Verified Benchmark Results (`benchmarks/RESULTS.md`)**  
  Document exact observed hardware specs, `k6` p50/p95/p99 ingestion latency, jobs/minute throughput, duplicate prevention proof (`0` duplicates), and circuit breaker recovery timings.

> **Phase 8 Gate:** Reproducible `k6` benchmarks run & verified metrics saved → **Git Commit & Push**.

---

## Phase 9: GitHub CI/CD, Documentation & Production Cloud Deployment (`M57`–`M60`)

- [ ] **`M57` — GitHub Actions CI Pipeline (`.github/workflows/ci.yml`)**  
  Automate `pnpm typecheck`, `pnpm lint`, Postgres 16 + Redis 7 service containers, Prisma migrations, Vitest unit & integration suites, and Next.js build check on every push/PR.
- [ ] **`M58` — Production Dockerfiles & Flagship `README.md`**  
  Create multi-stage Dockerfiles for `apps/api` and `apps/worker`; write an engineer-grade `README.md` with architecture diagram, local 1-command setup, demo screenshots/GIF, and verified `k6` metrics (zero clutter files!).
- [ ] **`M59` — Cloud Production Deployment**  
  Deploy `apps/web` to **Vercel**, `apps/api` + `apps/worker` to **Render / Fly.io**, PostgreSQL to **Neon / Supabase**, and Redis to **Upstash** with production environment variables & CORS locked down.
- [ ] **`M60` — Live Production Verification & GitHub Showcase Polish**  
  Run live smoke tests on the deployed URL, execute a live Chaos Burst on production, confirm CI badge is green, set GitHub repo description/topics/live URL, and pin **RelayFlow** as #1 repository on `Shaurya-agrawal782`.

> **Phase 9 Gate:** Live demo URL + green GitHub Actions CI + verified tag `v1.0.0` → **Shipped.**

---

## Suggested Work Rhythm

- **Per Session:** Pick 1 Phase (or 3–4 modules), build + write tests + run verification + commit & push.
- **No Skipping Gates:** If tests fail or TypeScript errors exist, fix them before moving to the next phase.
- **Live Status Updates:** Check off `[x]` each module here as soon as its verification passes.
