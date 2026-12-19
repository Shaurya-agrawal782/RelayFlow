import type { FastifyInstance } from 'fastify';
import { prisma, type Prisma } from '@relayflow/db';
import type { AuthPreHandler } from '../plugins/auth.js';
import {
  createWorkflowSchema,
  redactWorkflowNodeConfig,
  validateWorkflowDag,
  workflowEdgeSchema,
  workflowNodeSchema,
  type ApiEnv,
  type WorkflowEdgeInput,
  type WorkflowNodeInput,
} from '@relayflow/shared';
import { assertSafeWebhookUrl } from '@relayflow/shared/security';
import { z } from 'zod';

const updateWorkflowSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(500).optional(),
  isActive: z.boolean().optional(),
  rateLimitRps: z.coerce.number().int().min(1).max(1000).optional(),
  nodes: z.array(workflowNodeSchema).min(1).max(100).optional(),
  edges: z.array(workflowEdgeSchema).max(300).optional(),
});

async function validateNodesSecurity(
  nodes: Pick<WorkflowNodeInput, 'id' | 'type' | 'config'>[],
  env: ApiEnv,
): Promise<void> {
  const allowMockSinkOrigin = env.DEMO_MODE ? env.PUBLIC_API_URL : undefined;
  for (const node of nodes) {
    if (node.type !== 'HTTP') continue;
    const rawUrl = node.config?.url;
    if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
      throw Object.assign(new Error(`HTTP node "${node.id}" requires a valid target url.`), {
        statusCode: 400,
        code: 'INVALID_NODE_CONFIG',
      });
    }
    await assertSafeWebhookUrl(rawUrl, {
      selfOrigin: env.PUBLIC_API_URL,
      allowMockSinkOrigin,
    });
  }
}

function serializeWorkflow(wf: {
  id: string;
  name: string;
  slug: string;
  description: string;
  version: number;
  isActive: boolean;
  rateLimitRps: number;
  createdAt: Date;
  updatedAt: Date;
  nodes: Array<{
    nodeKey: string;
    type: string;
    label: string;
    positionX: number;
    positionY: number;
    configJson: unknown;
  }>;
  edges: Array<{
    edgeKey: string;
    sourceNodeKey: string;
    targetNodeKey: string;
    conditionExpr: string | null;
  }>;
}) {
  return {
    id: wf.id,
    name: wf.name,
    slug: wf.slug,
    description: wf.description,
    version: wf.version,
    isActive: wf.isActive,
    rateLimitRps: wf.rateLimitRps,
    createdAt: wf.createdAt.toISOString(),
    updatedAt: wf.updatedAt.toISOString(),
    nodes: wf.nodes.map((n) => ({
      id: n.nodeKey,
      type: n.type,
      label: n.label,
      position: { x: n.positionX, y: n.positionY },
      config: redactWorkflowNodeConfig((n.configJson ?? {}) as Record<string, unknown>),
    })),
    edges: wf.edges.map((e) => ({
      id: e.edgeKey,
      source: e.sourceNodeKey,
      target: e.targetNodeKey,
      condition: e.conditionExpr ?? undefined,
    })),
  };
}

export async function registerWorkflowRoutes(
  app: FastifyInstance,
  options: { env: ApiEnv; authPreHandler: AuthPreHandler; readPreHandler?: AuthPreHandler },
): Promise<void> {
  const readOpts = options.readPreHandler ? { preHandler: options.readPreHandler } : {};

  app.get('/v1/workflows', readOpts, async () => {
    const workflows = await prisma.workflow.findMany({
      include: { nodes: true, edges: true },
      orderBy: { updatedAt: 'desc' },
    });
    return { workflows: workflows.map(serializeWorkflow) };
  });

  app.get<{ Params: { idOrSlug: string } }>(
    '/v1/workflows/:idOrSlug',
    readOpts,
    async (request, reply) => {
      const { idOrSlug } = request.params;
      const wf = await prisma.workflow.findFirst({
        where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        include: { nodes: true, edges: true },
      });
      if (!wf) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: `Workflow "${idOrSlug}" not found.`,
        });
      }
      return { workflow: serializeWorkflow(wf) };
    },
  );

  app.post(
    '/v1/workflows',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      const body = createWorkflowSchema.extend({
        description: z.string().max(500).default(''),
      }).parse(request.body);

      const dagCheck = validateWorkflowDag(body.nodes, body.edges);
      if (!dagCheck.valid) {
        return reply.status(400).send({
          error: 'INVALID_DAG',
          message: dagCheck.errors[0] ?? 'Workflow graph validation failed.',
          errors: dagCheck.errors,
        });
      }

      await validateNodesSecurity(body.nodes, options.env);

      const created = await prisma.workflow.create({
        data: {
          name: body.name,
          slug: body.slug,
          description: body.description,
          isActive: body.isActive,
          rateLimitRps: body.rateLimitRps,
          nodes: {
            create: body.nodes.map((n: WorkflowNodeInput) => ({
              nodeKey: n.id,
              type: n.type,
              label: n.label,
              positionX: n.position.x,
              positionY: n.position.y,
              configJson: n.config as Prisma.InputJsonValue,
            })),
          },
          edges: {
            create: body.edges.map((e: WorkflowEdgeInput) => ({
              edgeKey: e.id,
              sourceNodeKey: e.source,
              targetNodeKey: e.target,
              conditionExpr: e.condition ?? null,
            })),
          },
        },
        include: { nodes: true, edges: true },
      });

      return reply.status(201).send({ workflow: serializeWorkflow(created) });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/v1/workflows/:id',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      const { id } = request.params;
      const body = updateWorkflowSchema.parse(request.body);

      const existing = await prisma.workflow.findUnique({
        where: { id },
        include: { nodes: true, edges: true },
      });
      if (!existing) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: `Workflow "${id}" not found.`,
        });
      }

      const nextNodes: WorkflowNodeInput[] =
        body.nodes ??
        existing.nodes.map((n) => ({
          id: n.nodeKey,
          type: n.type,
          label: n.label,
          position: { x: n.positionX, y: n.positionY },
          config: (n.configJson ?? {}) as Record<string, unknown>,
        }));

      const nextEdges: WorkflowEdgeInput[] =
        body.edges ??
        existing.edges.map((e) => ({
          id: e.edgeKey,
          source: e.sourceNodeKey,
          target: e.targetNodeKey,
          condition: e.conditionExpr ?? undefined,
        }));

      if (body.nodes || body.edges) {
        const dagCheck = validateWorkflowDag(nextNodes, nextEdges);
        if (!dagCheck.valid) {
          return reply.status(400).send({
            error: 'INVALID_DAG',
            message: dagCheck.errors[0] ?? 'Workflow graph validation failed.',
            errors: dagCheck.errors,
          });
        }
        await validateNodesSecurity(nextNodes, options.env);
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (body.nodes || body.edges) {
          await tx.workflowEdge.deleteMany({ where: { workflowId: id } });
          await tx.workflowNode.deleteMany({ where: { workflowId: id } });
        }

        return tx.workflow.update({
          where: { id },
          data: {
            name: body.name,
            description: body.description,
            isActive: body.isActive,
            rateLimitRps: body.rateLimitRps,
            version: { increment: 1 },
            ...(body.nodes || body.edges
              ? {
                  nodes: {
                    create: nextNodes.map((n) => ({
                      nodeKey: n.id,
                      type: n.type,
                      label: n.label,
                      positionX: n.position.x,
                      positionY: n.position.y,
                      configJson: n.config as Prisma.InputJsonValue,
                    })),
                  },
                  edges: {
                    create: nextEdges.map((e) => ({
                      edgeKey: e.id,
                      sourceNodeKey: e.source,
                      targetNodeKey: e.target,
                      conditionExpr: e.condition ?? null,
                    })),
                  },
                }
              : {}),
          },
          include: { nodes: true, edges: true },
        });
      });

      return { workflow: serializeWorkflow(updated) };
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/v1/workflows/:id',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      const { id } = request.params;
      const existing = await prisma.workflow.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: `Workflow "${id}" not found.`,
        });
      }
      await prisma.workflow.delete({ where: { id } });
      return reply.status(204).send();
    },
  );
}
