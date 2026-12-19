import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  relayflowPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.relayflowPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.relayflowPrisma = prisma;
}

export async function disconnectDb(): Promise<void> {
  await prisma.$disconnect();
}

export { Prisma, PrismaClient } from '@prisma/client';
export type {
  Workflow,
  WorkflowNode,
  WorkflowEdge,
  WorkflowRun,
  StepAttempt,
  EndpointHealth,
  DeadLetterJob,
  User,
  ApiToken,
  WorkflowNodeType,
  RunStatus,
  AttemptStatus,
  CircuitState,
  UserRole,
} from '@prisma/client';
