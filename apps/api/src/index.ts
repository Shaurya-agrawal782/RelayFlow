import { loadEnvIfMissing } from './lib/env.js';

loadEnvIfMissing();

const { disconnectDb } = await import('@relayflow/db');
const { buildApiServer } = await import('./app.js');

async function start() {
  const server = await buildApiServer();
  const listenPort = Number(process.env.PORT) || server.env.API_PORT;
  await server.app.listen({
    port: listenPort,
    host: server.env.API_HOST,
  });

  const shutdown = async (signal: string) => {
    server.app.log.info({ signal }, 'Shutting down RelayFlow API server...');
    await server.close();
    await disconnectDb();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('Failed to start RelayFlow API:', err);
  process.exit(1);
});
