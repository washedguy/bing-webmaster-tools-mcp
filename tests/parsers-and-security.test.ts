import { describe, expect, it } from 'vitest';
import {
  decodeCrawlIssuesBitmask,
  normalizeBingResponse,
  parseBingDate,
} from '../src/client/parsers.js';
import {
  assertHttpUrl,
  assertPinnedBingUrl,
  assertPinnedIndexNowUrl,
  assertUrlBelongsToSite,
  isToolAllowedInMode,
  sanitizeSecrets,
} from '../src/security.js';

describe('Bing WCF date & response parsers', () => {
  it('parses /Date(ms-offset)/ and /Date(ms)/ to ISO-8601', () => {
    expect(parseBingDate('/Date(1720854000000-0700)/')).toBe('2024-07-13T07:00:00.000Z');
    expect(parseBingDate('/Date(1720854000000)/')).toBe('2024-07-13T07:00:00.000Z');
  });

  it('converts .NET DateTime.MinValue to null', () => {
    expect(parseBingDate('/Date(-62135596800000)/')).toBeNull();
  });

  it('unwraps {"d": ...}, strips __type, and recursively normalizes dates', () => {
    const raw = {
      d: [
        {
          __type: 'QueryStats:#Microsoft.Bing.Webmaster.Api',
          Date: '/Date(1720854000000-0700)/',
          Query: 'bing mcp',
          Clicks: 42,
        },
      ],
    };
    expect(normalizeBingResponse(raw)).toEqual([
      {
        Date: '2024-07-13T07:00:00.000Z',
        Query: 'bing mcp',
        Clicks: 42,
      },
    ]);
  });

  it('decodes CrawlIssues bitmask flags accurately', () => {
    // 4 (Code4xx) + 8 (Code5xx) + 16 (BlockedByRobotsTxt) = 28
    const decoded = decodeCrawlIssuesBitmask(28);
    expect(decoded.map((d) => d.code)).toEqual(['Code4xx', 'Code5xx', 'BlockedByRobotsTxt']);
    expect(decoded.find((d) => d.code === 'Code5xx')?.severity).toBe('critical');
    expect(decodeCrawlIssuesBitmask(0)).toEqual([]);
  });
});

describe('Security guards', () => {
  it('pins outbound Bing requests strictly to ssl.bing.com JSON API', () => {
    expect(() =>
      assertPinnedBingUrl(new URL('https://ssl.bing.com/webmaster/api.svc/json/GetUserSites?apikey=x')),
    ).not.toThrow();

    expect(() =>
      assertPinnedBingUrl(new URL('https://ssl.bing.com/webmaster/api.svc/soap/GetUserSites')),
    ).toThrow(/Blocked outbound request/);

    expect(() =>
      assertPinnedBingUrl(new URL('https://evil.example.com/webmaster/api.svc/json/GetUserSites')),
    ).toThrow(/Blocked outbound request/);

    expect(() =>
      assertPinnedBingUrl(new URL('http://ssl.bing.com/webmaster/api.svc/json/GetUserSites')),
    ).toThrow(/Blocked outbound request/);
  });

  it('pins IndexNow strictly to https://api.indexnow.org/indexnow', () => {
    expect(() => assertPinnedIndexNowUrl(new URL('https://api.indexnow.org/indexnow'))).not.toThrow();
    expect(() => assertPinnedIndexNowUrl(new URL('https://evil.example.com/indexnow'))).toThrow();
  });

  it('redacts API keys, query params, and bearer tokens from strings', () => {
    const secret = 'super-secret-bing-key-123';
    const raw = `GET https://ssl.bing.com/webmaster/api.svc/json/GetUserSites?apikey=${secret}&foo=1 Authorization: Bearer tok_999`;
    const safe = sanitizeSecrets(raw, [secret]);
    expect(safe).not.toContain(secret);
    expect(safe).not.toContain('tok_999');
    expect(safe).toContain('apikey=***REDACTED***');
    expect(safe).toContain('Bearer ***REDACTED***');
  });

  it('validates URLs and site host ownership', () => {
    expect(() => assertHttpUrl('https://example.com/page')).not.toThrow();
    expect(() => assertHttpUrl('javascript:alert(1)')).toThrow();
    expect(() => assertUrlBelongsToSite('https://blog.example.com/post', 'https://example.com/')).not.toThrow();
    expect(() => assertUrlBelongsToSite('https://www.example.com/post', 'https://example.com/')).not.toThrow();
    expect(() => assertUrlBelongsToSite('https://other-domain.com/post', 'https://example.com/')).toThrow(/host mismatch/);
  });

  it('enforces tiered safety mode hierarchy', () => {
    expect(isToolAllowedInMode('readonly', 'readonly')).toBe(true);
    expect(isToolAllowedInMode('submit', 'readonly')).toBe(false);
    expect(isToolAllowedInMode('full', 'readonly')).toBe(false);

    expect(isToolAllowedInMode('readonly', 'submit')).toBe(true);
    expect(isToolAllowedInMode('submit', 'submit')).toBe(true);
    expect(isToolAllowedInMode('full', 'submit')).toBe(false);

    expect(isToolAllowedInMode('full', 'full')).toBe(true);
  });
});
