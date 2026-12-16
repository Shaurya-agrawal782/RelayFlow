import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { parseApiEnv, parseWorkerEnv } from '../packages/shared/dist/index.js';

function loadDotEnv(envPath) {
  const raw = fs.readFileSync(envPath, 'utf8');
  const parsed = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

function checkTcp(host, port, label) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(2500);
    socket.on('connect', () => {
      socket.destroy();
      resolve({ label, ok: true });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ label, ok: false, reason: 'connection timeout' });
    });
    socket.on('error', (err) => {
      const detail = err.code || err.message || (err.errors && err.errors[0]?.code) || 'connection refused';
      resolve({ label, ok: false, reason: detail });
    });
  });
}

async function main() {
  const envFile = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envFile)) {
    throw new Error('.env file not found at project root');
  }

  const envMap = loadDotEnv(envFile);
  const apiEnv = parseApiEnv(envMap);
  const workerEnv = parseWorkerEnv(envMap);
  console.log('OK: .env validated (API port:', apiEnv.API_PORT, 'Worker concurrency:', workerEnv.WORKER_CONCURRENCY + ')');

  const pgUrl = new URL(apiEnv.DATABASE_URL);
  const redisUrl = new URL(apiEnv.REDIS_URL);

  const checks = await Promise.all([
    checkTcp(pgUrl.hostname, Number(pgUrl.port || 5432), 'PostgreSQL'),
    checkTcp(redisUrl.hostname, Number(redisUrl.port || 6379), 'Redis'),
  ]);

  let allServicesUp = true;
  for (const res of checks) {
    if (res.ok) {
      console.log(`OK: ${res.label} reachable`);
    } else {
      allServicesUp = false;
      console.log(`WARN: ${res.label} not reachable (${res.reason})`);
    }
  }

  if (!allServicesUp) {
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error('FAIL:', err.message);
  process.exit(1);
});
