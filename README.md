# RelayFlow

**Distributed Webhook & DAG Workflow Execution Engine** — Reliable event orchestration, atomic idempotency, Redis Lua token-bucket rate limiting, exponential backoff with jitter, circuit breaking, DLQ partial replay, and live WebSocket execution telemetry.

## Architecture & Build Roadmap

- Specification Document: [RelayFlow_Project_Specification.pdf](./RelayFlow_Project_Specification.pdf)
- Modular Execution Plan: [plan.md](./plan.md)

## Monorepo Structure

```text
├── apps/
│   ├── web/        # Next.js + React Flow DAG Studio, Trace Waterfall & Chaos UI
│   ├── api/        # Fastify Ingestion Gateway, Workflow CRUD & WebSocket Stream
│   └── worker/     # Stateless BullMQ DAG Executor, Rate Limiter & Circuit Breaker
├── packages/
│   ├── shared/     # Zod env & domain schemas, DAG validator, security & retry helpers
│   └── db/         # PostgreSQL + Prisma schema, migrations & seed scripts
├── scripts/        # Verification & dev tooling
└── docker-compose.yml
```

## Quick Local Setup

```bash
cp .env.example .env
pnpm install
pnpm infra:up
pnpm verify:phase0
```

**Distributed Webhook & DAG Workflow Execution Engine** — Reliable event orchestration, atomic idempotency, Redis Lua token-bucket rate limiting, exponential backoff with jitter, circuit breaking, DLQ partial replay, and live WebSocket execution telemetry.

## Architecture & Build Roadmap

- Specification Document: [RelayFlow_Project_Specification.pdf](./RelayFlow_Project_Specification.pdf)
- Modular Execution Plan: [plan.md](./plan.md)

## Monorepo Structure

```text
├── apps/
│   ├── web/        # Next.js + React Flow DAG Studio, Trace Waterfall & Chaos UI
│   ├── api/        # Fastify Ingestion Gateway, Workflow CRUD & WebSocket Stream
│   └── worker/     # Stateless BullMQ DAG Executor, Rate Limiter & Circuit Breaker
├── packages/
│   ├── shared/     # Zod env & domain schemas, DAG validator, security & retry helpers
│   └── db/         # PostgreSQL + Prisma schema, migrations & seed scripts
├── scripts/        # Verification & dev tooling
└── docker-compose.yml
```

## Quick Local Setup

```bash
cp .env.example .env
pnpm install
pnpm infra:up
pnpm verify:phase0
```
