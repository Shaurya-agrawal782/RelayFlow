import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.API_URL || 'http://bench-api:4000';
const API_KEY = __ENV.API_KEY || 'rf_bench_key_7e09294cd6c7df60ca2ee2f4c7ebc';
const SLUG = __ENV.WORKFLOW_SLUG || 'bench-ingest';
const RUN_TAG = __ENV.RUN_TAG || String(Date.now());

const acceptedCounter = new Counter('relayflow_ingest_accepted');

export const options = {
  stages: [
    { duration: '5s', target: 15 },
    { duration: '15s', target: 40 },
    { duration: '5s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const idemKey = `k6_load_${RUN_TAG}_${__VU}_${__ITER}`;
  const res = http.post(
    `${BASE_URL}/v1/ingest/${SLUG}`,
    JSON.stringify({
      payload: {
        orderId: `ord_${__VU}_${__ITER}`,
        amount: 2500,
        source: 'k6-load',
      },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
        'Idempotency-Key': idemKey,
      },
    },
  );

  const ok = check(res, {
    'status is 202': (r) => r.status === 202,
    'accepted and non-deduplicated': (r) => {
      try {
        const body = r.json();
        return Boolean(body && body.accepted === true && body.deduplicated === false);
      } catch {
        return false;
      }
    },
  });

  if (ok) {
    acceptedCounter.add(1);
  }
}
