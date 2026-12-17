import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const COMPOSE_FILE = path.join(ROOT, 'benchmarks', 'docker-compose.yml');
const BENCH_API = 'http://127.0.0.1:4010';
const BENCH_API_KEY = 'rf_bench_key_7e09294cd6c7df60ca2ee2f4c7ebc';
const BENCH_DB_URL =
  'postgresql://relayflow:relayflow_dev_password@localhost:5433/relayflow_bench?schema=public';

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  return execSync(cmd, {
    stdio: opts.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env: { ...process.env, ...(opts.env ?? {}) },
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BENCH_API}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(500);
  }
  throw new Error('Timed out waiting for bench-api /health');
}

async function apiJson(pathname, init = {}) {
  const res = await fetch(`${BENCH_API}${pathname}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-api-key': BENCH_API_KEY,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

async function ensureBenchmarkWorkflow(slug, targetUrl, rateLimitRps = 1000, maxRetries = 1) {
  const existing = await apiJson(`/v1/workflows/${slug}`);
  const payload = {
    name: `Benchmark ${slug}`,
    slug,
    rateLimitRps,
    isActive: true,
    nodes: [
      {
        id: 't1',
        type: 'TRIGGER',
        label: 'Ingest Hook',
        position: { x: 0, y: 0 },
        config: { path: `POST /v1/ingest/${slug}` },
      },
      {
        id: 'h1',
        type: 'HTTP',
        label: 'Mock Sink Delivery',
        position: { x: 0, y: 120 },
        config: {
          url: targetUrl,
          method: 'POST',
          timeoutMs: 3000,
          rateLimitRps,
          maxRetries,
          signHmac: true,
        },
      },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'h1' }],
  };

  if (existing.status === 200 && existing.data?.workflow?.id) {
    const upd = await apiJson(`/v1/workflows/${existing.data.workflow.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        rateLimitRps: payload.rateLimitRps,
        isActive: true,
        nodes: payload.nodes,
        edges: payload.edges,
      }),
    });
    return upd.data.workflow;
  }

  const created = await apiJson('/v1/workflows', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (created.status !== 201) {
    throw new Error(`Failed creating benchmark workflow ${slug}: ${JSON.stringify(created)}`);
  }
  return created.data.workflow;
}

function queryPg(sql) {
  const out = spawnSync(
    'docker',
    [
      'compose',
      '-f',
      COMPOSE_FILE,
      'exec',
      '-T',
      'bench-postgres',
      'psql',
      '-U',
      'relayflow',
      '-d',
      'relayflow_bench',
      '-tAc',
      sql,
    ],
    { encoding: 'utf8' },
  );
  if (out.status !== 0) {
    throw new Error(`psql failed: ${out.stderr}`);
  }
  return out.stdout.trim();
}

async function waitForQueueDrain(slug, expectedTotal) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const doneCount = Number(
      queryPg(
        `SELECT COUNT(*) FROM workflow_runs wr JOIN workflows w ON wr.workflow_id = w.id WHERE w.slug = '${slug}' AND wr.status IN ('SUCCEEDED', 'DEAD_LETTER')`,
      ),
    );
    const totalCount = Number(
      queryPg(
        `SELECT COUNT(*) FROM workflow_runs wr JOIN workflows w ON wr.workflow_id = w.id WHERE w.slug = '${slug}'`,
      ),
    );
    if (doneCount >= expectedTotal && totalCount >= expectedTotal) {
      return { doneCount, totalCount };
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${slug} queue drain (expected ${expectedTotal})`);
}

function runK6(scriptName, envVars, summaryFile) {
  const envFlags = Object.entries(envVars).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  const cmd = [
    'docker',
    'run',
    '--rm',
    '--network',
    'relayflow_bench_net',
    '-v',
    `${path.join(ROOT, 'benchmarks')}:/scripts`,
    ...envFlags,
    'grafana/k6:latest',
    'run',
    '--summary-trend-stats=avg,min,med,max,p(90),p(95),p(99)',
    '--summary-export',
    `/scripts/${summaryFile}`,
    `/scripts/${scriptName}`,
  ];
  console.log(`\n> ${cmd.join(' ')}`);
  const res = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`k6 ${scriptName} exited with ${res.status}`);
  }
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'benchmarks', summaryFile), 'utf8'));
}

function metricBucket(m) {
  return m?.values ?? m ?? {};
}

async function runThroughputPass(workersCount) {
  console.log(`\n=== Scaling bench-worker=${workersCount} ===`);
  run(`docker compose -f "${COMPOSE_FILE}" up -d --scale bench-worker=${workersCount}`);
  await waitForHealth();
  await sleep(2000);

  const loadSlug = `bench-ingest-w${workersCount}`;
  await ensureBenchmarkWorkflow(loadSlug, 'http://bench-api:4000/v1/mock-sink/healthy', 1000, 1);

  const runTag = `w${workersCount}_${Date.now()}`;
  const k6Summary = runK6(
    'ingest-load.js',
    {
      API_URL: 'http://bench-api:4000',
      API_KEY: BENCH_API_KEY,
      WORKFLOW_SLUG: loadSlug,
      RUN_TAG: runTag,
    },
    `out-ingest-w${workersCount}.json`,
  );

  const acceptedRuns = Number(
    queryPg(
      `SELECT COUNT(*) FROM workflow_runs wr JOIN workflows w ON wr.workflow_id = w.id WHERE w.slug = '${loadSlug}'`,
    ),
  );

  await waitForQueueDrain(loadSlug, acceptedRuns);

  const spanStats = queryPg(
    `SELECT ROUND(EXTRACT(EPOCH FROM (MAX(wr.finished_at) - MIN(wr.started_at)))::numeric, 3), COUNT(*) FROM workflow_runs wr JOIN workflows w ON wr.workflow_id = w.id WHERE w.slug = '${loadSlug}' AND wr.status = 'SUCCEEDED'`,
  );
  const [wallSecStr, succeededStr] = spanStats.split('|');
  const wallSec = Math.max(0.1, Number(wallSecStr));
  const succeededCount = Number(succeededStr);
  const runsPerMin = Math.round((succeededCount / wallSec) * 60);
  const jobsPerMin = Math.round(((succeededCount * 2) / wallSec) * 60);

  const reqs = metricBucket(k6Summary.metrics.http_reqs);
  const dur = metricBucket(k6Summary.metrics.http_req_duration);
  const failed = metricBucket(k6Summary.metrics.http_req_failed);

  return {
    workersCount,
    k6: {
      requests: reqs.count ?? 0,
      rps: Number((reqs.rate ?? 0).toFixed(2)),
      p50Ms: Number((dur.med ?? 0).toFixed(2)),
      p95Ms: Number((dur['p(95)'] ?? 0).toFixed(2)),
      p99Ms: Number((dur['p(99)'] ?? dur.max ?? 0).toFixed(2)),
      failRate: Number((failed.rate ?? failed.value ?? 0).toFixed(4)),
    },
    execution: {
      acceptedRuns,
      succeededCount,
      wallSec,
      runsPerMin,
      jobsPerMin,
    },
  };
}

async function runIdempotencyStormPass() {
  const stormSlug = 'bench-storm';
  await ensureBenchmarkWorkflow(stormSlug, 'http://bench-api:4000/v1/mock-sink/healthy', 1000, 1);

  const stormTag = `storm_${Date.now()}`;
  const k6Summary = runK6(
    'idempotency-storm.js',
    {
      API_URL: 'http://bench-api:4000',
      API_KEY: BENCH_API_KEY,
      WORKFLOW_SLUG: stormSlug,
      STORM_TAG: stormTag,
    },
    'out-storm.json',
  );

  const dbRows = Number(
    queryPg(
      `SELECT COUNT(*) FROM workflow_runs WHERE idempotency_key LIKE 'storm_${stormTag}_%'`,
    ),
  );

  await waitForQueueDrain(stormSlug, 10);

  const reqs = metricBucket(k6Summary.metrics.http_reqs);
  const dur = metricBucket(k6Summary.metrics.http_req_duration);
  const created = metricBucket(k6Summary.metrics.relayflow_storm_created);
  const dedup = metricBucket(k6Summary.metrics.relayflow_storm_deduplicated);

  return {
    totalRequests: reqs.count ?? 0,
    createdCount: created.count ?? null,
    dedupCount: dedup.count ?? null,
    dbRowsCreated: dbRows,
    duplicatesDetected: dbRows - 10,
    p95Ms: Number((dur['p(95)'] ?? 0).toFixed(2)),
  };
}

function execRedis(args) {
  const out = spawnSync(
    'docker',
    ['compose', '-f', COMPOSE_FILE, 'exec', '-T', 'bench-redis', 'redis-cli', ...args],
    { encoding: 'utf8' },
  );
  if (out.status !== 0) {
    throw new Error(`redis-cli failed: ${out.stderr}`);
  }
  return out.stdout.trim();
}

async function runCircuitBreakerRecoveryPass() {
  // Clear prior healthy throughput samples so sliding window evaluates strictly the outage simulation
  execRedis([
    'DEL',
    'rf:cb:bench-api:4000:state',
    'rf:cb:bench-api:4000:events',
    'rf:cb:bench-api:4000:probe',
  ]);
  queryPg(`DELETE FROM endpoint_health WHERE target_host = 'bench-api:4000'`);

  const cbSlug = 'bench-cb-recovery';
  const wf = await ensureBenchmarkWorkflow(
    cbSlug,
    'http://bench-api:4000/v1/mock-sink/chaos?failRatePct=100',
    100,
    0,
  );

  const startTrip = Date.now();
  for (let i = 0; i < 6; i += 1) {
    await apiJson(`/v1/ingest/${cbSlug}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': `cb_trip_${Date.now()}_${i}` },
      body: JSON.stringify({ payload: { probeTest: true, idx: i } }),
    });
    await sleep(60);
  }

  let openStateRow = '';
  const openDeadline = Date.now() + 10_000;
  while (Date.now() < openDeadline) {
    openStateRow = queryPg(
      `SELECT circuit_state FROM endpoint_health WHERE target_host = 'bench-api:4000'`,
    );
    if (openStateRow === 'OPEN') break;
    await sleep(100);
  }
  const timeToTripMs = Date.now() - startTrip;

  // Switch sink to healthy so the next probe after 15s cooldown recovers HALF_OPEN -> CLOSED
  await ensureBenchmarkWorkflow(
    cbSlug,
    'http://bench-api:4000/v1/mock-sink/chaos?failRatePct=0',
    100,
    0,
  );

  const probeStart = Date.now();
  await apiJson(`/v1/ingest/${cbSlug}`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `cb_probe_${Date.now()}` },
    body: JSON.stringify({ payload: { probeRecovery: true } }),
  });

  let closedRow = '';
  const recoveryDeadline = Date.now() + 30_000;
  while (Date.now() < recoveryDeadline) {
    closedRow = queryPg(
      `SELECT circuit_state FROM endpoint_health WHERE target_host = 'bench-api:4000'`,
    );
    if (closedRow === 'CLOSED') break;
    await sleep(250);
  }
  const recoveryMs = Date.now() - probeStart;

  return {
    workflowId: wf.id,
    trippedState: openStateRow,
    timeToTripMs,
    recoveredState: closedRow,
    recoveryMs,
  };
}

async function main() {
  try {
    run(`docker compose -f "${COMPOSE_FILE}" down -v`);
    run(`docker compose -f "${COMPOSE_FILE}" build`);
    run(`docker compose -f "${COMPOSE_FILE}" up -d bench-postgres bench-redis`);

    // Wait cleanly for bench-postgres readiness before applying Prisma migrations
    for (let i = 0; i < 30; i += 1) {
      try {
        if (queryPg('SELECT 1') === '1') break;
      } catch {
        // retry
      }
      await sleep(500);
    }
    run(`pnpm --filter @relayflow/db exec prisma migrate deploy`, {
      env: { DATABASE_URL: BENCH_DB_URL },
    });

    const w2 = await runThroughputPass(2);
    const w4 = await runThroughputPass(4);
    const storm = await runIdempotencyStormPass();
    const cb = await runCircuitBreakerRecoveryPass();

    const report = {
      timestamp: new Date().toISOString(),
      w2,
      w4,
      storm,
      circuitBreaker: cb,
    };

    fs.writeFileSync(
      path.join(ROOT, 'benchmarks', 'out-report.json'),
      JSON.stringify(report, null, 2),
    );
    console.log('\n=== BENCHMARK REPORT ===\n' + JSON.stringify(report, null, 2));
  } finally {
    run(`docker compose -f "${COMPOSE_FILE}" down -v`);
  }
}

main().catch((err) => {
  console.error('Benchmark harness failed:', err);
  process.exit(1);
});
