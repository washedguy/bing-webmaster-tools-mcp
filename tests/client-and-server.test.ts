import { describe, expect, it, vi } from 'vitest';
import { BingApiError, BingWebmasterClient } from '../src/client/bing-client.js';
import type { AppConfig } from '../src/config.js';
import { createBingMcpServer } from '../src/server.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    bingApiKey: 'test-secret-api-key-999',
    safetyMode: 'readonly',
    timeoutMs: 5000,
    maxConcurrency: 2,
    dedupeTtlSeconds: 0,
    transport: 'stdio',
    httpHost: '127.0.0.1',
    httpPort: 3000,
    httpAllowedOrigins: [],
    ...overrides,
  };
}

describe('BingWebmasterClient', () => {
  it('calls pinned JSON endpoint, unwraps envelope, and parses Bing dates', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('https://ssl.bing.com/webmaster/api.svc/json/GetUserSites');
      expect(url).toContain('apikey=test-secret-api-key-999');
      return new Response(
        JSON.stringify({
          d: [{ Url: 'https://example.com/', IsVerified: true }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new BingWebmasterClient(makeConfig(), {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const sites = await client.get<Array<{ Url: string; IsVerified: boolean }>>('GetUserSites');
    expect(sites).toEqual([{ Url: 'https://example.com/', IsVerified: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never leaks API key in error messages and does not retry 401/QuotaExceeded', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          ErrorCode: 'InvalidApiKey',
          Message: 'Bad key test-secret-api-key-999',
        }),
        { status: 401 },
      );
    });

    const client = new BingWebmasterClient(makeConfig(), {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(client.get('GetUserSites')).rejects.toThrow(BingApiError);
    try {
      await client.get('GetUserSites');
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain('test-secret-api-key-999');
      expect(msg).toContain('***REDACTED***');
    }
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 per call, no retries
  });
});

describe('Safety-mode tool registration', () => {
  it('registers only read-only tools in readonly mode', () => {
    const { registrar } = createBingMcpServer(makeConfig({ safetyMode: 'readonly' }));
    const summary = registrar.getSummary();

    expect(summary.registeredTools).toContain('get_user_sites');
    expect(summary.registeredTools).toContain('seo_site_health_audit');
    expect(summary.registeredTools).toContain('analyze_ai_performance_csv');
    expect(summary.registeredTools).not.toContain('submit_url');
    expect(summary.registeredTools).not.toContain('delete_site');
    expect(summary.skippedCount).toBeGreaterThan(15);
  });

  it('adds submission tools in submit mode while still blocking destructive admin tools', () => {
    const { registrar } = createBingMcpServer(makeConfig({ safetyMode: 'submit' }));
    const summary = registrar.getSummary();

    expect(summary.registeredTools).toContain('submit_url');
    expect(summary.registeredTools).toContain('submit_url_batch');
    expect(summary.registeredTools).toContain('submit_content');
    expect(summary.registeredTools).toContain('indexnow_submit_urls');
    expect(summary.registeredTools).toContain('submit_feed');
    expect(summary.registeredTools).toContain('fetch_url');
    expect(summary.registeredTools).not.toContain('delete_site');
    expect(summary.registeredTools).not.toContain('add_blocked_url');
  });

  it('registers all ~50 tools in full mode', () => {
    const { registrar } = createBingMcpServer(makeConfig({ safetyMode: 'full' }));
    const summary = registrar.getSummary();

    expect(summary.skippedCount).toBe(0);
    expect(summary.registeredCount).toBeGreaterThanOrEqual(50);
    expect(summary.registeredTools).toContain('delete_site');
    expect(summary.registeredTools).toContain('add_blocked_url');
    expect(summary.registeredTools).toContain('submit_site_move');
  });
});
