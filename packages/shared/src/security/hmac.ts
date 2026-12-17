import crypto from 'node:crypto';

export const SIGNATURE_HEADER_NAME = 'x-relayflow-sig';

export interface VerifySignatureInput {
  secret: string;
  signatureHeader: string | undefined;
  rawBody: string;
  /** Override current UNIX epoch seconds (defaults to now). */
  nowSec?: number;
  /** Replay tolerance window in seconds (default 300s = 5 min). */
  toleranceSec?: number;
}

export interface VerifySignatureResult {
  valid: boolean;
  reason?: string;
  timestampSec?: number;
}

/**
 * Generates an HMAC-SHA256 signature header in the form:
 *   t=<unix_seconds>,v1=<hex_digest>
 */
export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const digest = crypto.createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

/**
 * Verifies an incoming X-RelayFlow-Sig header using timestamp tolerance + constant-time compare.
 */
export function verifyWebhookSignature({
  secret,
  signatureHeader,
  rawBody,
  nowSec = Math.floor(Date.now() / 1000),
  toleranceSec = 300,
}: VerifySignatureInput): VerifySignatureResult {
  if (!signatureHeader || !signatureHeader.trim()) {
    return { valid: false, reason: 'Missing signature header' };
  }

  let parsedTimestamp: number | undefined;
  let parsedSig: string | undefined;

  for (const part of signatureHeader.split(',')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key === 't' && /^\d+$/.test(val)) {
      parsedTimestamp = Number(val);
    } else if (key === 'v1' && /^[0-9a-fA-F]{64}$/.test(val)) {
      parsedSig = val.toLowerCase();
    }
  }

  if (parsedTimestamp === undefined || !parsedSig) {
    return { valid: false, reason: 'Malformed signature header' };
  }

  if (Math.abs(nowSec - parsedTimestamp) > toleranceSec) {
    return {
      valid: false,
      reason: 'Signature timestamp outside allowed replay window',
      timestampSec: parsedTimestamp,
    };
  }

  const expectedDigest = crypto
    .createHmac('sha256', secret)
    .update(`${parsedTimestamp}.${rawBody}`, 'utf8')
    .digest();
  const actualDigest = Buffer.from(parsedSig, 'hex');

  if (expectedDigest.length !== actualDigest.length) {
    return { valid: false, reason: 'Digest length mismatch', timestampSec: parsedTimestamp };
  }

  const matched = crypto.timingSafeEqual(expectedDigest, actualDigest);
  if (!matched) {
    return { valid: false, reason: 'Signature verification failed', timestampSec: parsedTimestamp };
  }

  return { valid: true, timestampSec: parsedTimestamp };
}
