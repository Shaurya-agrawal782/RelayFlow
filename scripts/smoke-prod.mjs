/**
 * Post-deployment smoke verification script against live production endpoints.
 * Usage:
 *   PROD_API_URL=https://relayflow-api.onrender.com \
 *   PROD_WEB_URL=https://relayflow.vercel.app \
 *   RELAYFLOW_API_KEY=rf_prod_... \
 *   node scripts/smoke-prod.mjs
 */

const apiBase = (process.env.PROD_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const webBase = (process.env.PROD_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
const apiKey = process.env.RELAYFLOW_API_KEY || '';
const runBurst = process.env.SMOKE_CHAOS_BURST === 'true';

async function checkJson(name, url, init = {}) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`[${name}] HTTP ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

async function main() {
  console.log(`Verifying API: ${apiBase}`);
  const health = await checkJson('API /health', `${apiBase}/health`);
  if (health.status !== 'ok' || health.postgres !== 'up' || health.redis !== 'up') {
    throw new Error(`Unexpected /health response: ${JSON.stringify(health)}`);
  }
  console.log('✓ /health ok (postgres=up, redis=up)');

  const wfData = await checkJson('API /v1/workflows', `${apiBase}/v1/workflows`);
  console.log(`✓ /v1/workflows (${wfData.workflows?.length ?? 0} workflows)`);

  const metricsRes = await fetch(`${apiBase}/metrics`);
  if (!metricsRes.ok) {
    throw new Error(`/metrics failed with ${metricsRes.status}`);
  }
  const metricsText = await metricsRes.text();
  if (!metricsText.includes('relayflow_up 1')) {
    throw new Error('Prometheus /metrics missing relayflow_up gauge');
  }
  console.log('✓ /metrics Prometheus exposition verified');

  console.log(`Verifying Web: ${webBase}`);
  const webRes = await fetch(webBase);
  if (!webRes.ok) {
    throw new Error(`Frontend ${webBase} returned HTTP ${webRes.status}`);
  }
  console.log(`✓ Frontend reachable (HTTP ${webRes.status})`);

  if (runBurst) {
    const burst = await checkJson('POST /v1/simulator/burst', `${apiBase}/v1/simulator/burst`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      body: JSON.stringify({
        burstSize: 10,
        failureRatePct: 30,
        targetLatencyMs: 50,
        rateLimitRps: 20,
      }),
    });
    console.log(`✓ Chaos Burst accepted (burstId=${burst.burstId}, queued=${burst.queuedCount})`);
  }

  console.log('\nAll production smoke checks passed cleanly.');
}

main().catch((err) => {
  console.error('Production smoke check failed:', err);
  process.exit(1);
});
