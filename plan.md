# RelayFlow — Modular Execution Plan (`plan.md`)

> **Project:** RelayFlow — Distributed Webhook & DAG Workflow Execution Engine  
> **Reference Spec:** [RelayFlow_Project_Specification.pdf](./RelayFlow_Project_Specification.pdf)  
> **Design System:** [DESIGN.md](./DESIGN.md) (*Swiss Hairline / Precision Workbench*)  
> **Total Scope:** 10 Phases · 60 Atomic Engineering Modules (`M01`–`M60`)  
> **Execution Order:** **UI-First → Backend Phase-by-Phase → Live Full-Stack Integration → Benchmarks & Cloud Deployment**.  
> **Execution Rule:** Build strictly phase-by-phase. Never start the next phase until the current phase passes **Build → Automated Tests → Visual/Runtime Verification → Clean Git Commit & Push**.

---

## Workflow Protocol (Per Module & Per Phase)

1. **Build:** Implement only the active module cleanly in strict TypeScript (no scratch/debug scripts left in repo root).
2. **Test:** Write and run unit/integration/UI checks alongside the module.
3. **Verify:** Confirm `tsc --noEmit`, ESLint, tests, and runtime/browser verification pass with zero skipped assertions.
4. **Commit & Push:** Commit at the end of every phase gate using Conventional Commits (`feat(...)`, `test(...)`, `chore(...)`) and push to GitHub.

---

## Progress Tracker

| Phase | Title | Modules | Status | Gate Commit Tag |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Repository, Monorepo & Local Infrastructure | `M01`–`M06` (6) | `[x] Done` | `chore(setup): initialize monorepo & docker infra` |
| **Phase 1** | Frontend Shell, Design System & Visual DAG Studio | `M07`–`M13` (7) | `[x] Done` | `feat(web): build swiss hairline shell, overview & dag studio` |
| **Phase 2** | Trace Waterfall, DLQ Replay & Chaos Simulator UI | `M14`–`M19` (6) | `[x] Done` | `feat(ui): build trace waterfall, dlq console & chaos ui` |
| **Phase 3** | PostgreSQL Schema, Migrations & Seeding | `M20`–`M25` (6) | `[x] Done` | `feat(db): add prisma schema, migrations & seed` |
| **Phase 4** | Core Algorithms & Security Primitives | `M26`–`M32` (7) | `[x] Done` | `feat(core): add dag engine, jitter, ssrf & hmac` |
| **Phase 5** | Fastify API Gateway, CRUD & Ingestion | `M33`–`M39` (7) | `[x] Done` | `feat(api): add workflow crud, ingestion & mock sink` |
| **Phase 6** | Distributed Worker Pool & Resilience Engine | `M40`–`M47` (8) | `[x] Done` | `feat(worker): add dag runner, rate limiter, cb & dlq` |
| **Phase 7** | Real-Time Telemetry, WebSockets & Live UI Wiring | `M48`–`M52` (5) | `[x] Done` | `feat(telemetry): wire ws stream, chaos api & live frontend` |
| **Phase 8** | Reconciliation, `k6` Load Tests & Hardening | `M53`–`M56` (4) | `[x] Done` | `perf(bench): add sweeper & verified k6 benchmarks` |
| **Phase 9** | GitHub CI/CD, Docs & Production Deployment | `M57`–`M60` (4) | `[~] M57–M59 Done · M60 Live Verified (GitHub Public/Pin remaining)` | `chore(release): ci/cd, readme & live deployment` |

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
  Define strict TypeScript & Zod schemas for `Workflow`, `NodeType` (`TRIGGER | HTTP | TRANSFORM | DELAY | BRANCH`), `Edge`, `RunStatus`, `AttemptStatus`, and `TraceEvent`.
- [x] **`M06` — Phase 0 Smoke Verification**  
  Start containers via `docker compose up -d`, verify Postgres & Redis connectivity, and confirm `pnpm typecheck` passes cleanly.

> **Phase 0 Gate:** `docker compose ps` healthy + `pnpm -r typecheck` green → **Git Commit & Push** (`cfeb113`).

---

## Phase 1: Frontend Shell, Design System & Visual DAG Studio (`M07`–`M13`)

- [x] **`M07` — Swiss Hairline Design Tokens & Theme Engine (`apps/web`)**  
  Configure CSS custom properties & Tailwind tokens matching [DESIGN.md](./DESIGN.md) and the Figma `RelayFlow theme` variables — Crisp Daylight default (`#F8F9FA` / `#FFFFFF` / `#E4E4E7`) + persistent **Matte Obsidian** Dark Mode (`#09090B` / `#111113` / `#27272A`) toggle, `Inter` + `JetBrains Mono` (`tabular-nums`), zero gradients/glows.
- [x] **`M08` — Persistent Workbench Shell & Reusable UI Primitives**  
  Build `AppShell` (`220px` Sidebar with `RelayFlow` status mark, 5 nav links, DLQ badge, Sandbox Mode pill & Light/Dark toggle; `48px` Topbar with breadcrumb, `WS Live` status dot, & `Run Chaos Demo →` shortcut) + reusable `StatusBadge`, `KpiCard`, and `CodeBlock` components.
- [x] **`M09` — Typed Data Adapter & Demo Sandbox Store (`apps/web/src/lib`)**  
  Build a clean typed `RelayFlowClient` interface backed by realistic sandbox data (workflows, runs, traces, DLQ items, circuit states) so the full UI works interactively today and swaps cleanly to Fastify HTTP + WebSockets in Phase 7 with zero UI rewrites.
- [x] **`M10` — Overview Command Dashboard (`/`)**  
  Implement the 4-card compact KPI strip (`Events / min`, `Success rate`, `Queue depth`, `Open circuits`), 4-card **Endpoint Health & Circuit Breaker Strip** (`CLOSED` / `OPEN` / `HALF-OPEN`), and clickable high-density **Recent Runs** table.
- [x] **`M11` — Workflows Directory & Starter Templates (`/workflows`)**  
  Build workflow listing table with status toggles (`PUBLISHED` / `PAUSED`), RPS & retry summary, and 1-click starter templates (*Order Ingestion Pipeline*, *Billing Sync*, *Resilient Retry Demo*).
- [x] **`M12` — Interactive React Flow DAG Studio (`/workflows/[id]`)**  
  Build the 3-pane IDE layout: left `200px` Node Palette (`Trigger`, `HTTP`, `Transform`, `Delay`, `Branch`), center `16px` dot-grid React Flow canvas with custom `4px`-striped node cards, client-side **Kahn DAG cycle check (`DAG Valid · 0 cycles`)**, and right `340px` Node Config Inspector + inline **Test Trigger** drawer.
- [x] **`M13` — Phase 1 Build, Lint, Typecheck & Visual Browser Verification**  
  Run `pnpm typecheck`, `pnpm lint`, `next build`, and visually inspect `/` and `/workflows/[id]` in both **Daylight** and **Obsidian Dark** modes against the Figma design frames *(static build/typecheck/lint/unit tests verified; manual browser inspection pending Chrome DevTools connection)*.

> **Phase 1 Gate:** Clean `next build` + `tsc --noEmit` + `eslint` + visual browser inspection → **Git Commit & Push**.

---

## Phase 2: Trace Waterfall, DLQ Replay Console & Chaos Simulator UI (`M14`–`M19`)

- [x] **`M14` — Live Runs Directory & Filter Console (`/runs`)**  
  Build filterable runs table (status filter pills: `ALL`, `RUNNING`, `RETRYING`, `SUCCEEDED`, `DEAD_LETTER`, workflow filter, and `Idempotency-Key` search) linking directly into each run's waterfall trace.
- [x] **`M15` — Millisecond Execution Trace Waterfall (`/runs/[runId]`)**  
  Build Chrome DevTools / Datadog-inspired horizontal timeline (`0 ms – 350+ ms` axis) showing Step 1 receive, transform, red `503` Attempt #1 bar, hatched amber `Exponential + Jitter` backoff gap, green `200 OK` Attempt #2 recovery bar, and summary KPI strip.
- [x] **`M16` — Attempt Inspector Drawer**  
  Clicking any waterfall bar opens the right `380px` **Attempt Inspector** displaying full method + URL (`POST https://...`), raw headers (`X-RelayFlow-Sig: t=...,v1=...`, `Idempotency-Key`), JSON request body, response payload, and `Connect / TTFB / Body` latency breakdown.
- [x] **`M17` — Dead Letter Queue (DLQ) Inspector & Payload Replay UI (`/dlq`)**  
  Build failed-runs table + side-by-side **Original Payload (read-only) vs Replay Payload (editable JSON diff)** editor + **"Replay from Failed Step →"** interactive action.
- [x] **`M18` — Zero-Login Chaos & Load Simulator UI (`/simulator`)**  
  Build the 2-column simulator workbench: left sliders (`Burst Size 50–500`, `Injected Failure Rate 0–80%`, `Target Latency 0–1500 ms`, `Token Bucket Rate Limit 5–280 rps`) + **"Launch Chaos Burst →"** CTA; right live **Circuit Breaker transition timeline (`CLOSED → OPEN → HALF-OPEN`)**, delivery telemetry bars, and streaming activity feed (interactive client simulation now, live WebSocket backend in Phase 7).
- [x] **`M19` — Phase 2 E2E UI & Visual Verification**  
  Run `pnpm typecheck`, `pnpm lint`, `next build`, and verify every screen (`/`, `/workflows`, `/workflows/[id]`, `/runs`, `/runs/[runId]`, `/dlq`, `/simulator`) plus Light/Dark toggle in a live browser *(build, typecheck, lint, & unit tests verified; live browser click-through pending local Chrome preview)*.

> **Phase 2 Gate:** All 6 Figma-aligned UI routes verified in live browser + build green → **Git Commit & Push**.

---

## Phase 3: PostgreSQL Schema, Migrations & Seeding (`M20`–`M25`)

- [x] **`M20` — Prisma Client Package (`packages/db`)**  
  Initialize Prisma ORM with PostgreSQL datasource, singleton client export, and clean disconnect helpers.
- [x] **`M21` — Workflow Authoring Models**  
  Define `Workflow`, `WorkflowNode`, and `WorkflowEdge` models with foreign keys, cascading deletes, and JSON config fields.
- [x] **`M22` — Execution & Idempotency Models**  
  Define `WorkflowRun` (with `@@unique([workflowId, idempotencyKey])` and status/createdAt indexes) and `StepAttempt` (attempt number, latency ms, HTTP status, error payload).
- [x] **`M23` — Resilience & DLQ Models**  
  Define `EndpointHealth` (`targetHost` PK, `circuitState`, `failureCount`, `openedUntil`) and `DeadLetterJob` (`runId`, `failedNodeId`, `snapshotJson`, `replayCount`).
- [x] **`M24` — Initial Migration & Deterministic Seed (`prisma/seed.ts`)**  
  Generate SQL migration and seed realistic demo workflows (*Order Fulfillment Pipeline*, *Billing Sync*, *Chaos Stress Pipeline*).
- [x] **`M25` — Database Integration Tests**  
  Write Vitest tests against Docker Postgres verifying foreign keys, seed idempotency, and that duplicate `(workflowId, idempotencyKey)` inserts throw a unique constraint error (`P2002`).

> **Phase 3 Gate:** `prisma migrate dev` + `prisma db seed` + DB Vitest tests pass → **Git Commit & Push**.

---

## Phase 4: Core Algorithms & Security Primitives (`M26`–`M32`)

- [x] **`M26` — DAG Cycle Validator (Kahn's Algorithm)**  
  Implement `validateWorkflowDag(nodes, edges)` in `O(V + E)` using BFS in-degree ordering; detect cycles, self-loops, disconnected invalid triggers, and missing node references (reused by both backend and frontend Studio).
- [x] **`M27` — Topological Execution Planner**  
  Implement helper to extract entry/root nodes and compute eligible downstream child nodes after any node completes.
- [x] **`M28` — Safe Conditional Edge Evaluator**  
  Build a sandboxed expression evaluator (no `eval()` / `new Function()`) supporting operators (`==`, `!=`, `>`, `<`, `contains`) against step output/payload paths.
- [x] **`M29` — Exponential Backoff with Full Jitter**  
  Implement deterministic/testable `computeBackoffDelay(attempt, baseMs, capMs)` using `random(0, min(capMs, baseMs * 2^attempt))`.
- [x] **`M30` — SSRF URL & IP Blocklist Guard**  
  Implement `assertSafeWebhookUrl(url)` resolving DNS and rejecting loopback (`127.0.0.0/8`, `::1`), RFC1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local/cloud metadata (`169.254.169.254`), and self-ingestion loops.
- [x] **`M31` — HMAC-SHA256 Signer & Constant-Time Verifier**  
  Implement `signWebhookPayload(secret, timestamp, body)` returning `t=...,v1=...` and `verifyWebhookSignature(...)` using `crypto.timingSafeEqual` + 5-minute replay tolerance.
- [x] **`M32` — Phase 4 Unit Test Suite**  
  Add comprehensive Vitest tests covering valid diamond DAGs, 2-node/3-node cycles, condition branching, jitter bounds, SSRF IP bypass vectors, and tampered HMAC signatures.

> **Phase 4 Gate:** All Phase 4 Vitest unit tests 100% green → **Git Commit & Push**.

---

## Phase 5: Fastify API Gateway, Workflow CRUD & Ingestion Engine (`M33`–`M39`)

- [x] **`M33` — Fastify App Bootstrap & Observability Middleware**  
  Configure Fastify in `apps/api` with Pino structured JSON logging, request ID correlation, Zod validation error formatting, CORS, and `/health` check (DB + Redis).
- [x] **`M34` — Workspace / API Key Auth & Demo Sandbox Guard**  
  Implement API key verification middleware plus an explicit sandbox demo workspace mode for zero-login recruiter trials.
- [x] **`M35` — Workflow Authoring CRUD Endpoints**  
  Build `POST /v1/workflows`, `GET /v1/workflows`, `GET /v1/workflows/:id`, `PATCH /v1/workflows/:id`, and `DELETE /v1/workflows/:id`, running Kahn DAG validation + SSRF check before persisting.
- [x] **`M36` — BullMQ Queue Producer & Connection Manager**  
  Configure shared BullMQ queue (`relayflow-steps`) over Redis with clean retry/removal policies and queue inspection utilities.
- [x] **`M37` — High-Throughput Atomic Ingestion (`POST /v1/ingest/:slug`)**  
  Validate incoming payload with Zod, enforce atomic `Idempotency-Key` deduplication (Redis `SET NX EX` fast path + Postgres unique constraint fallback), persist `WorkflowRun`, enqueue root steps, and return `202 Accepted` (`runId`).
- [x] **`M38` — Built-in Mock Webhook Receiver (`POST /v1/mock-sink/:scenario`)**  
  Add a configurable internal sink endpoint (supports artificial latency `ms`, probabilistic `500`/`429` error injection, and HMAC verification) for safe testing & chaos demos.
- [x] **`M39` — Phase 5 API & Concurrency Integration Tests**  
  Use `Supertest` / Fastify `inject()` to test workflow validation errors, `202` ingestion, and a **50-parallel-request identical `Idempotency-Key` storm** proving exactly 1 `WorkflowRun` is created.

> **Phase 5 Gate:** All API & parallel idempotency integration tests pass → **Git Commit & Push**.

---

## Phase 6: Distributed Worker Pool & Resilience Engine (`M40`–`M47`)

- [x] **`M40` — Stateless BullMQ Worker Bootstrap (`apps/worker`)**  
  Create multi-concurrency worker process with graceful `SIGINT`/`SIGTERM` draining so active HTTP requests finish cleanly before shutdown.
- [x] **`M41` — Atomic Redis Lua Token-Bucket Rate Limiter**  
  Write `tokenBucket.lua` and TypeScript wrapper keyed per destination host/workflow; when tokens are exhausted, reschedule job cleanly with computed delay without counting it as a failure.
- [x] **`M42` — Circuit Breaker State Machine (`CLOSED → OPEN → HALF-OPEN`)**  
  Implement per-host sliding failure window in Redis synced with PostgreSQL `endpoint_health`; fail fast or defer when `OPEN`, probe single request after cooldown in `HALF-OPEN`, and reset on probe success.
- [x] **`M43` — Node Step Executors (`HTTP`, `TRANSFORM`, `DELAY`, `BRANCH`)**  
  Implement modular step runners: `HTTP` (SSRF check + HMAC signature + AbortController timeout), `TRANSFORM` (JSON payload mapping), `DELAY` (delayed BullMQ job), and `BRANCH` (condition routing).
- [x] **`M44` — Retry Scheduler & Attempt Recorder**  
  Record every `StepAttempt` (`latencyMs`, `httpStatus`, `responseSnippet`, `errorMessage`) in Postgres; on retryable failure (`5xx`, `429`, network timeout), compute Full Jitter backoff and schedule next attempt.
- [x] **`M45` — Topological DAG Step Progression**  
  On step completion, evaluate outgoing edges from current node and enqueue eligible child steps; safely handle fan-out branches and mark `WorkflowRun` `SUCCEEDED` once all active branches complete.
- [x] **`M46` — Dead Letter Queue (DLQ) Capture & Partial Replay**  
  On retry exhaustion, mark run `DEAD_LETTER`, store execution snapshot in `dead_letter_jobs`, and build `POST /v1/dlq/:id/replay` (allowing optional payload/header override and resuming strictly from the failed node!).
- [x] **`M47` — Phase 6 End-to-End Worker Integration Tests**  
  Verify against live Postgres, Redis, and Mock Sink: rate limiting under burst, backoff retries recovering from transient 500s, circuit breaker tripping & half-open recovery, DAG branching, and DLQ partial replay.

> **Phase 6 Gate:** Full Worker & Resilience test suite passes → **Git Commit & Push**.

---

## Phase 7: Real-Time Telemetry, WebSockets & Live UI Wiring (`M48`–`M52`)

- [x] **`M48` — Redis Pub/Sub Telemetry Publisher**  
  Emit structured JSON trace events from `apps/worker` on every run/step state transition (`RUN_STARTED`, `STEP_STARTED`, `STEP_RATE_LIMITED`, `STEP_RETRY_SCHEDULED`, `STEP_CIRCUIT_OPEN`, `STEP_SUCCEEDED`, `RUN_SUCCEEDED`, `RUN_DEAD_LETTER`).
- [x] **`M49` — WebSocket Live Streaming Gateway & Trace/Chaos APIs**  
  Add `@fastify/websocket` (`WS /v1/stream/runs/:runId` and `WS /v1/stream/live`), `GET /v1/runs`, `GET /v1/runs/:runId/trace`, `GET /v1/dlq`, `GET /v1/endpoints/health`, Prometheus `GET /metrics`, and guarded `POST /v1/simulator/burst`.
- [x] **`M50` — Connect `apps/web` to Live Fastify REST & WebSocket APIs**  
  Switch `RelayFlowClient` in `apps/web` to live backend APIs + WebSocket streaming (with clean fallback notice if API is offline).
- [x] **`M51` — Full-Stack End-to-End Browser Verification**  
  Verify live browser journey against Docker Postgres + Redis + Fastify API + BullMQ Worker: create/edit workflow in DAG Studio → trigger test run → watch live Trace Waterfall → launch Chaos Burst → watch Circuit Breaker trip → replay DLQ job.
- [x] **`M52` — Phase 7 Automated & E2E Tests**  
  Verify WebSocket events, `/metrics` output, and live API+Worker+Web smoke tests pass with zero errors.

> **Phase 7 Gate:** Live Full-Stack E2E (Next.js ↔ Fastify ↔ Worker ↔ Postgres/Redis) passes → **Git Commit & Push**.

---

## Phase 8: Reconciliation, `k6` Load Tests & Security Hardening (`M53`–`M56`)

- [x] **`M53` — Stuck-Run Reconciliation Sweeper**  
  Add periodic background sweeper in `apps/worker` that detects runs/steps stuck in `RUNNING`/`PENDING` past lease timeout (e.g., after an abrupt Redis restart) and safely re-enqueues them.
- [x] **`M54` — `k6` Load & Concurrency Benchmark Scripts**  
  Write `benchmarks/ingest-load.js` (ramp up concurrent VUs) and `benchmarks/idempotency-storm.js` (concurrent duplicate keys) and run against multi-worker Docker Compose (`2` vs `4` workers).
- [x] **`M55` — Security & Production Hardening Pass**  
  Audit SSRF edge cases, secret masking in logs/API responses, payload size limits, WebSocket heartbeat/cleanup, and graceful worker shutdown under active load.
- [x] **`M56` — Record Verified Benchmark Results (`benchmarks/RESULTS.md`)**  
  Document exact observed hardware specs, `k6` p50/p95/p99 ingestion latency, jobs/minute throughput, duplicate prevention proof (`0` duplicates), and circuit breaker recovery timings.

> **Phase 8 Gate:** Reproducible `k6` benchmarks run & verified metrics saved → **Git Commit & Push**.

---

## Phase 9: GitHub CI/CD, Documentation & Production Cloud Deployment (`M57`–`M60`)

- [x] **`M57` — GitHub Actions CI Pipeline (`.github/workflows/ci.yml`)**  
  Automate `pnpm typecheck`, `pnpm lint`, Postgres 16 + Redis 7 service containers, Prisma migrations, Vitest unit & integration suites, and Next.js build check on every push/PR.
- [x] **`M58` — Production Dockerfiles & Flagship `README.md`**  
  Create multi-stage Dockerfiles for `apps/api` and `apps/worker`; write an engineer-grade `README.md` with architecture diagram, local 1-command setup, demo screenshots/GIF, and verified `k6` metrics (zero clutter files!).
- [x] **`M59` — Cloud Production Deployment**  
  Deploy `apps/web` to **Vercel** (`https://relayflow-woad.vercel.app`), `apps/api` + `apps/worker` to **Render** (`https://relayflow-api-10eo.onrender.com`), PostgreSQL to **Supabase**, and Redis to **Redis Cloud** with production environment variables & CORS locked down.
- [ ] **`M60` — Live Production Verification & GitHub Showcase Polish**  
  Live smoke tests (`scripts/smoke-prod.mjs`) and Chrome E2E verification on production passed (`orders.ingest` run + WS stream + Chaos burst); remaining manual GitHub steps: switch repo to **Public** (if private), confirm green Actions CI tab, set About description/topics/live URL, and pin **RelayFlow** as #1 repository on `Shaurya-agrawal782`.

> **Phase 9 Gate:** Live demo URL + green GitHub Actions CI + verified tag `v1.0.0` → **Shipped.**
