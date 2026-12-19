import './load-env.js';
import { hashPassword } from '@relayflow/shared/security';
import { prisma, disconnectDb } from '../src/index.js';

const mockSinkBaseUrl = (
  process.env.PUBLIC_API_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  'http://localhost:4000'
).replace(/\/+$/, '');

async function seed() {
  const workflows = [
    {
      slug: 'orders.ingest',
      name: 'Order Fulfillment Pipeline',
      description: 'Validate incoming orders, normalize the payload, and deliver downstream.',
      version: 12,
      isActive: true,
      rateLimitRps: 25,
      nodes: [
        {
          nodeKey: 'node_01',
          type: 'TRIGGER' as const,
          label: 'Receive order',
          positionX: 220,
          positionY: 70,
          configJson: { path: 'POST /hooks/orders' },
        },
        {
          nodeKey: 'node_02',
          type: 'TRANSFORM' as const,
          label: 'Normalize payload',
          positionX: 220,
          positionY: 205,
          configJson: { mapping: 'Map 6 fields · JSON' },
        },
        {
          nodeKey: 'node_03',
          type: 'HTTP' as const,
          label: 'Deliver webhook',
          positionX: 220,
          positionY: 340,
          configJson: {
            url: `${mockSinkBaseUrl}/v1/mock-sink/healthy`,
            method: 'POST',
            timeoutMs: 3000,
            contentType: 'application/json',
            rateLimitRps: 25,
            maxRetries: 3,
            backoffStrategy: 'Exponential + jitter',
            signHmac: true,
          },
        },
        {
          nodeKey: 'node_04',
          type: 'HTTP' as const,
          label: 'Write audit event',
          positionX: 220,
          positionY: 475,
          configJson: {
            url: `${mockSinkBaseUrl}/v1/mock-sink/healthy`,
            method: 'POST',
            timeoutMs: 2000,
            contentType: 'application/json',
            rateLimitRps: 20,
            maxRetries: 1,
            backoffStrategy: 'Exponential + jitter',
            signHmac: true,
          },
        },
      ],
      edges: [
        { edgeKey: 'e1', sourceNodeKey: 'node_01', targetNodeKey: 'node_02' },
        { edgeKey: 'e2', sourceNodeKey: 'node_02', targetNodeKey: 'node_03' },
        {
          edgeKey: 'e3',
          sourceNodeKey: 'node_03',
          targetNodeKey: 'node_04',
          conditionExpr: 'status == 200',
        },
      ],
    },
    {
      slug: 'billing.sync',
      name: 'Billing Invoice Sync',
      description: 'Sync finalized invoices with payment ledger and retry on downstream 5xx.',
      version: 7,
      isActive: true,
      rateLimitRps: 15,
      nodes: [
        {
          nodeKey: 'b_01',
          type: 'TRIGGER' as const,
          label: 'Invoice finalized',
          positionX: 220,
          positionY: 70,
          configJson: { path: 'POST /hooks/billing' },
        },
        {
          nodeKey: 'b_02',
          type: 'BRANCH' as const,
          label: 'Amount threshold',
          positionX: 220,
          positionY: 205,
          configJson: { expression: 'payload.amount >= 10000' },
        },
        {
          nodeKey: 'b_03',
          type: 'HTTP' as const,
          label: 'Sync billing webhook',
          positionX: 220,
          positionY: 340,
          configJson: {
            url: `${mockSinkBaseUrl}/v1/mock-sink/flaky`,
            method: 'POST',
            timeoutMs: 4000,
            contentType: 'application/json',
            rateLimitRps: 15,
            maxRetries: 4,
            backoffStrategy: 'Exponential + jitter',
            signHmac: true,
          },
        },
      ],
      edges: [
        { edgeKey: 'be1', sourceNodeKey: 'b_01', targetNodeKey: 'b_02' },
        {
          edgeKey: 'be2',
          sourceNodeKey: 'b_02',
          targetNodeKey: 'b_03',
          conditionExpr: 'payload.amount >= 10000',
        },
      ],
    },
    {
      slug: 'chaos.sandbox',
      name: 'Chaos Stress Pipeline',
      description: 'Dedicated sandbox pipeline for high-concurrency burst and circuit-breaker testing.',
      version: 1,
      isActive: true,
      rateLimitRps: 25,
      nodes: [
        {
          nodeKey: 'ch_01',
          type: 'TRIGGER' as const,
          label: 'Chaos Burst Trigger',
          positionX: 220,
          positionY: 80,
          configJson: { path: 'POST /v1/simulator/burst' },
        },
        {
          nodeKey: 'ch_02',
          type: 'HTTP' as const,
          label: 'Mock Sink Target',
          positionX: 220,
          positionY: 230,
          configJson: {
            url: `${mockSinkBaseUrl}/v1/mock-sink/chaos`,
            method: 'POST',
            timeoutMs: 2500,
            contentType: 'application/json',
            rateLimitRps: 25,
            maxRetries: 3,
            backoffStrategy: 'Exponential + jitter',
            signHmac: true,
          },
        },
      ],
      edges: [{ edgeKey: 'ce1', sourceNodeKey: 'ch_01', targetNodeKey: 'ch_02' }],
    },
  ];

  for (const wf of workflows) {
    const existing = await prisma.workflow.findUnique({ where: { slug: wf.slug } });
    if (!existing) {
      await prisma.workflow.create({
        data: {
          slug: wf.slug,
          name: wf.name,
          description: wf.description,
          version: wf.version,
          isActive: wf.isActive,
          rateLimitRps: wf.rateLimitRps,
          nodes: { create: wf.nodes },
          edges: { create: wf.edges },
        },
      });
    }
  }

  const endpoints = [
    { targetHost: 'api.fulfillment.io', circuitState: 'CLOSED' as const, failRatePct: 0.2 },
    { targetHost: 'hooks.billing.io', circuitState: 'OPEN' as const, failRatePct: 35.0 },
    { targetHost: 'events.partner.io', circuitState: 'HALF_OPEN' as const, failRatePct: 8.4 },
    { targetHost: 'ingest.audit.io', circuitState: 'CLOSED' as const, failRatePct: 0.0 },
  ];

  for (const ep of endpoints) {
    await prisma.endpointHealth.upsert({
      where: { targetHost: ep.targetHost },
      update: {},
      create: {
        targetHost: ep.targetHost,
        circuitState: ep.circuitState,
        failRatePct: ep.failRatePct,
      },
    });
  }

  if (process.env.DEMO_MODE !== 'false') {
    const demoUsers = [
      {
        email: 'admin@relayflow.dev',
        name: 'RelayFlow Admin',
        role: 'ADMIN' as const,
        password: process.env.DEMO_ADMIN_PASSWORD || 'RelayFlow#Admin2026',
      },
      {
        email: 'operator@relayflow.dev',
        name: 'RelayFlow Operator',
        role: 'OPERATOR' as const,
        password: process.env.DEMO_OPERATOR_PASSWORD || 'RelayFlow#Op2026',
      },
      {
        email: 'viewer@relayflow.dev',
        name: 'RelayFlow Viewer',
        role: 'VIEWER' as const,
        password: process.env.DEMO_VIEWER_PASSWORD || 'RelayFlow#View2026',
      },
    ];

    for (const account of demoUsers) {
      const existingUser = await prisma.user.findUnique({ where: { email: account.email } });
      if (!existingUser) {
        const passwordHash = await hashPassword(account.password);
        await prisma.user.create({
          data: {
            email: account.email,
            name: account.name,
            role: account.role,
            passwordHash,
          },
        });
      }
    }
  }

  console.log('Seed completed cleanly: workflows, endpoint health, and demo users initialized.');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectDb();
  });
