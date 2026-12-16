# RelayFlow — Design System & UI Architecture (`DESIGN.md`)

> **Design Philosophy:** *Precision Workbench* — Inspired by **Stripe Dashboard**, **Hookdeck**, and **Vercel Geist**.  
> **Anti-AI-Slop Mandate:** Zero neon glows, zero purple/cyan gradients, zero glassmorphism blur cards, zero decorative emojis, zero fake marketing hero sections. Every pixel serves engineering clarity, high information density, and immediate usability.

---

## 1. Visual Theme: Swiss Hairline (Crisp Daylight Default + Matte Obsidian Toggle)

95% of student and AI-scaffolded dashboards default to dark neon glassmorphism. RelayFlow uses a **Crisp Daylight Workbench** as its default theme (with an optional **Matte Obsidian** dark toggle) so interviewers immediately recognize a serious production developer tool.

### Color Palette

| Token | Daylight (Default) | Obsidian (Dark Mode) | Usage |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F8F9FA` | `#09090B` | Main application background |
| `--bg-surface` | `#FFFFFF` | `#111113` | Cards, sidebar, inspector drawers, DAG nodes |
| `--bg-subtle` | `#F3F4F6` | `#18181B` | Table headers, code blocks, hover states |
| `--border-hairline` | `#E4E4E7` | `#27272A` | `1px solid` structural borders (replaces drop shadows) |
| `--border-strong` | `#D4D4D8` | `#3F3F46` | Active input borders, focused DAG nodes |
| `--text-primary` | `#09090B` | `#FAFAFA` | Headings, primary data values |
| `--text-secondary` | `#52525B` | `#A1A1AA` | Labels, descriptions, secondary table cells |
| `--text-muted` | `#71717A` | `#71717A` | Timestamps, metadata, placeholders |
| `--accent-primary` | `#2563EB` | `#3B82F6` | Primary CTAs (`Save`, `Launch Burst`), active tab indicator |

### Strictly Semantic Status Tokens (Only Used for Live System State)

- **Healthy / `SUCCEEDED` / `CLOSED` / `2xx`:** Text `#047857`, Dot `#10B981`, Badge bg `#ECFDF5`, Border `#A7F3D0`
- **Warning / `RETRYING` / `RATE_LIMITED` / `HALF_OPEN` / `429`:** Text `#B45309`, Dot `#F59E0B`, Badge bg `#FFFBEB`, Border `#FDE68A`
- **Critical / `DEAD_LETTER` / `OPEN` / `5xx`:** Text `#B91C1C`, Dot `#EF4444`, Badge bg `#FEF2F2`, Border `#FECACA`

---

## 2. Typography, Radii & Elevation

- **UI Sans:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` (tight heading tracking `-0.02em`)
- **Telemetry / Code Mono:** `"JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Consolas, monospace`
- **Mandatory `tabular-nums`:** All latencies (`18 ms`), RPS metrics, timestamps (`01:08:22.412`), HTTP codes (`202`, `503`), and run IDs use `font-variant-numeric: tabular-nums` so live streaming numbers never jitter horizontally.
- **Border Radius:** Tight technical radii only — `6px` for buttons/inputs/badges, `8px` for cards/DAG nodes. Avoid `rounded-2xl` / `rounded-3xl`.
- **Elevation:** Flat `1px solid var(--border-hairline)` everywhere. Subtle shadow (`0 4px 16px rgba(0,0,0,0.06)`) reserved strictly for floating inspector drawers and modals.

---

## 3. Navigation & Screen Architecture (Zero Marketing Fluff)

Opening RelayFlow drops the user **directly into the live workbench** (no fake landing page, no signup gate):

### Persistent Chrome
- **Left Sidebar (`220px` fixed):** Clean monospace brand mark (`RelayFlow` + live green/amber connection dot), 5 crisp navigation items (`Overview`, `Workflows`, `Live Runs`, `Dead Letter Queue`, `Chaos Simulator`), and a bottom **Sandbox Status** badge + **Light/Dark** theme toggle.
- **Top Context Bar (`48px`):** Breadcrumb path, live WebSocket stream indicator (`Live` green pulse dot), and quick **"Run Chaos Demo →"** shortcut.

### Core Screens

1. **Overview (`/`):**
   - 4-column compact KPI strip (`Events / min`, `Success Rate`, `Queue Depth`, `Open Circuits`) — `72px` height, crisp numbers, zero bloated decorative charts.
   - **Endpoint Health Strip:** Compact cards per destination host showing live Circuit Breaker state (`CLOSED` / `OPEN` / `HALF-OPEN`) and failure rate.
   - **Recent Runs Table:** Live auto-updating table with Run ID, Workflow slug, Idempotency Key, Status pill, Duration, and Time.

2. **Visual DAG Studio (`/workflows/[id]`):**
   - **3-Pane IDE Layout:**
     - Left (`200px`): Node palette (`Trigger`, `HTTP Webhook`, `Transform`, `Delay`, `Condition Branch`).
     - Center (Flexible): **React Flow Canvas** with crisp `16px` dot-grid (`#D4D4D8`), rectangular nodes featuring a `3px` left color accent bar (slate for Trigger, cobalt for HTTP, amber for Delay, emerald for Transform), monospace node ID, and concise config summary (`POST · 20 rps · 3 retries`).
     - Right (`340px` Inspector): Clean technical form for URL, method, headers, timeout, rate limit RPS, and retry policy + inline **Test Payload Drawer** to trigger a real run directly.
   - **Cycle Detection Banner:** Connecting a loop shows an immediate crisp inline alert explaining why Kahn's topological validation rejected the edge.

3. **Execution Trace Waterfall (`/runs/[runId]`):**
   - **Stripe / Datadog-inspired Split View:**
     - Left/Top: Timeline waterfall bars aligned on a millisecond axis showing queue wait vs HTTP execution vs exponential-backoff retry gaps, updating live via WebSocket.
     - Right (`380px` Attempt Inspector): Displays raw outgoing `X-RelayFlow-Sig` HMAC header, request JSON, HTTP status, response snippet, and latency breakdown.

4. **Dead Letter Queue Console (`/dlq`):**
   - High-density table of exhausted runs (`DEAD_LETTER`) showing failed node, failure reason, and attempt count.
   - Clicking a row opens an editable JSON payload/header diff view with a single primary **"Replay from Failed Step"** button.

5. **Zero-Login Chaos & Load Simulator (`/simulator`):**
   - Built specifically so any recruiter or interviewer can verify the entire distributed engine in **10 seconds without creating an account**:
     - **Left Controls:** Sliders/presets for Burst Size (`50–500` events), Injected Failure Rate (`0%–80%`), Artificial Target Latency (`0–1500 ms`), and Token Bucket Rate Limit (`5–200 rps`), plus **"Launch Chaos Burst"** button.
     - **Right Live Telemetry:** Real-time progress bars for `Queued → Rate-Limited → Retrying → Succeeded → Dead-Letter`, live **Circuit Breaker State Pill (`CLOSED → OPEN → HALF-OPEN`)**, and streaming run links you can click straight into the Trace Waterfall.
