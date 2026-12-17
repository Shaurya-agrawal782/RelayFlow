/**
 * Combined single-container launcher for free-tier hosting (e.g., Render Free Web Service)
 * where background `type: worker` services are unavailable on the $0 plan.
 *
 * Runs optional idempotent Prisma deploy + seed on boot (when RUN_DB_INIT_ON_START=true),
 * then supervises both `apps/api/dist/index.js` and `apps/worker/dist/index.js`.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';

const rootDir = process.cwd();
const runDbInit = process.env.RUN_DB_INIT_ON_START === 'true';

function resolveLocalBin(binName) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  const candidates = [
    path.join(rootDir, 'packages', 'db', 'node_modules', '.bin', `${binName}${ext}`),
    path.join(rootDir, 'node_modules', '.bin', `${binName}${ext}`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return binName;
}

function runDbBootstrap() {
  if (!runDbInit) return;

  console.log('[relayflow-free] Running idempotent Prisma migrate deploy...');
  const migrate = spawnSync(
    resolveLocalBin('prisma'),
    ['migrate', 'deploy', '--schema=packages/db/prisma/schema.prisma'],
    {
      cwd: rootDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: process.env,
    },
  );
  if (migrate.error || migrate.status !== 0) {
    console.error(
      `[relayflow-free] prisma migrate deploy failed (status=${migrate.status})`,
      migrate.error ?? '',
    );
    process.exit(migrate.status ?? 1);
  }

  console.log('[relayflow-free] Running idempotent database seed...');
  const seed = spawnSync(
    resolveLocalBin('tsx'),
    ['prisma/seed.ts'],
    {
      cwd: path.join(rootDir, 'packages', 'db'),
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: process.env,
    },
  );
  if (seed.error || seed.status !== 0) {
    console.error(
      `[relayflow-free] seed script failed (status=${seed.status})`,
      seed.error ?? '',
    );
    process.exit(seed.status ?? 1);
  }
}

runDbBootstrap();

const children = [];
let shuttingDown = false;

function startChild(name, entryRelPath) {
  const child = spawn(process.execPath, [path.join(rootDir, entryRelPath)], {
    cwd: rootDir,
    stdio: 'inherit',
    env: process.env,
  });
  children.push({ name, child });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[relayflow-free] ${name} exited unexpectedly (code=${code}, signal=${signal})`);
    shutdown(code && code !== 0 ? code : 1);
  });

  return child;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const { child } of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }

  const forceTimer = setTimeout(() => {
    for (const { child } of children) {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    }
    process.exit(exitCode);
  }, 5000);
  forceTimer.unref();

  Promise.all(
    children.map(
      ({ child }) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          child.once('exit', () => resolve());
        }),
    ),
  ).then(() => {
    clearTimeout(forceTimer);
    process.exit(exitCode);
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

startChild('api', 'apps/api/dist/index.js');
startChild('worker', 'apps/worker/dist/index.js');
