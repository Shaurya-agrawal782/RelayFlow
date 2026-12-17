export { prisma } from '@relayflow/db';
import { ATTEMPT_STATUSES, RUN_STATUSES } from '@relayflow/shared';

export const RUN_STATUSES_MAP = {
  runs: RUN_STATUSES,
  attempts: ATTEMPT_STATUSES,
} as const;
