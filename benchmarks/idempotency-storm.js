import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.API_URL || 'http://bench-api:4000';
const API_KEY = __ENV.API_KEY || 'rf_bench_key_7e09294cd6c7df60ca2ee2f4c7ebc';
const SLUG = __ENV.WORKFLOW_SLUG || 'bench-ingest';
const STORM_TAG = __ENV.STORM_TAG || String(Date.now());

const KEYS = Array.from({ length: 10 }, (_, i) => `storm_${STORM_TAG}_key_${i + 1}`);

const freshCreations = new Counter('relayflow_storm_created');
const deduplicatedHits = new Counter('relayflow_storm_deduplicated');

export const options = {
  scenarios: {
    idempotency_storm: {
      executor: 'shared-iterations',
      vus: 40,
      iterations: 1000,
      maxDuration: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
  },
};

export default function () {
  const key = KEYS[__ITER % KEYS.length];
  const res = http.post(
    `${BASE_URL}/v1/ingest/${SLUG}`,
    JSON.stringify({
      payload: {
        stormTag: STORM_TAG,
        keySlot: __ITER % KEYS.length,
      },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
        'Idempotency-Key': key,
      },
    },
  );

  check(res, {
    'status is 202': (r) => r.status === 202,
    'accepted true': (r) => {
      try {
        return r.json('accepted') === true;
      } catch {
        return false;
      }
    },
  });

  try {
    const dedup = res.json('deduplicated');
    if (dedup === true) deduplicatedHits.add(1);
    else if (dedup === false) freshCreations.add(1);
  } catch {
    // checked above
  }
}
