import { describe, expect, it } from 'vitest';
import {
  SsrfBlockedError,
  assertSafeWebhookUrl,
  isBlockedIp,
  signWebhookPayload,
  verifyWebhookSignature,
} from './index.js';

describe('SSRF Guard & IP Blocklist', () => {
  it('blocks private IPv4, loopback, CGNAT, and cloud metadata CIDRs', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('10.0.0.42')).toBe(true);
    expect(isBlockedIp('172.16.0.1')).toBe(true);
    expect(isBlockedIp('192.168.1.10')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('100.64.0.1')).toBe(true);
    expect(isBlockedIp('8.8.8.8')).toBe(false);
  });

  it('blocks IPv6 loopback, ULA, link-local, and IPv4-mapped SSRF bypass vectors', () => {
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('::')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedIp('::ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('rejects DNS rebinding / hostnames resolving to private IPs', async () => {
    await expect(
      assertSafeWebhookUrl('https://evil-rebind.example.com/hook', {
        dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    ).rejects.toThrow(SsrfBlockedError);

    const safeUrl = await assertSafeWebhookUrl('https://hooks.stripe.com/events', {
      dnsLookup: async () => [{ address: '54.187.205.235', family: 4 }],
    });
    expect(safeUrl.hostname).toBe('hooks.stripe.com');
  });

  it('rejects non-HTTP protocols, self-loops, and allows only explicit mock-sink origin paths', async () => {
    await expect(assertSafeWebhookUrl('file:///etc/passwd')).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeWebhookUrl('http://localhost:4000/v1/ingest/orders', {
        selfOrigin: 'http://localhost:4000',
        allowMockSinkOrigin: 'http://localhost:4000',
      }),
    ).rejects.toThrow(SsrfBlockedError);

    await expect(
      assertSafeWebhookUrl('http://localhost:5432/admin', {
        allowMockSinkOrigin: 'http://localhost:4000',
      }),
    ).rejects.toThrow(SsrfBlockedError);

    const mockUrl = await assertSafeWebhookUrl('http://localhost:4000/v1/mock-sink/chaos', {
      selfOrigin: 'http://localhost:4000',
      allowMockSinkOrigin: 'http://localhost:4000',
    });
    expect(mockUrl.pathname).toBe('/v1/mock-sink/chaos');
  });

  it('blocks SSRF encoding bypasses (hex/int IPs, trailing FQDN dots, 6to4 IPv6)', async () => {
    expect(isBlockedIp('2002:7f00:0001::1')).toBe(true);
    await expect(assertSafeWebhookUrl('http://localhost./hook')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(
      assertSafeWebhookUrl('http://metadata.google.internal./computeMetadata'),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeWebhookUrl('http://0x7f000001/hook')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(assertSafeWebhookUrl('http://2130706433/hook')).rejects.toThrow(
      SsrfBlockedError,
    );
  });
});

describe('HMAC-SHA256 Webhook Signer & Verifier', () => {
  const secret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const body = JSON.stringify({ event: 'order.created', orderId: 'ord_101' });

  it('signs and verifies valid payload within timestamp window', () => {
    const ts = 1797500000;
    const header = signWebhookPayload(secret, ts, body);
    const result = verifyWebhookSignature({
      secret,
      signatureHeader: header,
      rawBody: body,
      nowSec: ts + 45,
    });
    expect(result.valid).toBe(true);
    expect(result.timestampSec).toBe(ts);
  });

  it('rejects expired timestamps and tampered payloads', () => {
    const ts = 1797500000;
    const header = signWebhookPayload(secret, ts, body);

    const expired = verifyWebhookSignature({
      secret,
      signatureHeader: header,
      rawBody: body,
      nowSec: ts + 600,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toContain('replay window');

    const tampered = verifyWebhookSignature({
      secret,
      signatureHeader: header,
      rawBody: '{"event":"order.created","orderId":"ord_999"}',
      nowSec: ts + 10,
    });
    expect(tampered.valid).toBe(false);
  });
});
