import type { DecodedCrawlIssue } from './types.js';

const BING_DATE_REGEX = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/;
// .NET DateTime.MinValue is 0001-01-01T00:00:00Z = -62135596800000 ms
const DOTNET_MIN_DATE_MS = -62135596800000;

/**
 * Parses Microsoft WCF JSON date strings like "/Date(1720854000000-0700)/"
 * into standard ISO-8601 UTC strings. Returns null for .NET MinValue dates.
 */
export function parseBingDate(value: string): string | null {
  const match = BING_DATE_REGEX.exec(value);
  if (!match) return value;

  const ms = Number.parseInt(match[1] ?? '', 10);
  if (!Number.isFinite(ms)) return null;
  if (ms <= DOTNET_MIN_DATE_MS + 86400000) return null;

  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Recursively unwraps Bing's {"d": ...} envelope, strips WCF "__type" noise,
 * and converts all "/Date(...)/" values to ISO-8601 strings.
 */
export function normalizeBingResponse<T = unknown>(raw: unknown): T {
  const unwrapped =
    raw !== null &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    'd' in (raw as Record<string, unknown>)
      ? (raw as Record<string, unknown>).d
      : raw;

  return normalizeNode(unwrapped) as T;
}

function normalizeNode(node: unknown): unknown {
  if (node === null || node === undefined) return node;

  if (typeof node === 'string') {
    if (BING_DATE_REGEX.test(node)) {
      return parseBingDate(node);
    }
    return node;
  }

  if (Array.isArray(node)) {
    return node.map((item) => normalizeNode(item));
  }

  if (typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === '__type') continue;
      out[key] = normalizeNode(value);
    }
    return out;
  }

  return node;
}

interface CrawlIssueFlagDef {
  bit: number;
  code: string;
  severity: 'critical' | 'warning' | 'info';
  description: string;
}

/**
 * Bitmask definitions matching Microsoft.Bing.Webmaster.Api.Interfaces.UrlWithCrawlIssues.CrawlIssues
 */
const CRAWL_ISSUE_FLAGS: readonly CrawlIssueFlagDef[] = [
  { bit: 1, code: 'Code301', severity: 'info', description: 'HTTP 301 Permanent Redirect' },
  { bit: 2, code: 'Code302', severity: 'info', description: 'HTTP 302 Temporary Redirect' },
  { bit: 4, code: 'Code4xx', severity: 'warning', description: 'HTTP 4xx Client Error (e.g. 404 Not Found)' },
  { bit: 8, code: 'Code5xx', severity: 'critical', description: 'HTTP 5xx Server Error' },
  { bit: 16, code: 'BlockedByRobotsTxt', severity: 'warning', description: 'Blocked by robots.txt' },
  { bit: 32, code: 'ContainsMalware', severity: 'critical', description: 'Infected with malware' },
  { bit: 64, code: 'ImportantUrlBlockedByRobotsTxt', severity: 'critical', description: 'Important URL blocked by robots.txt' },
  { bit: 128, code: 'DnsFailure', severity: 'critical', description: 'DNS resolution failure' },
  { bit: 256, code: 'ConnectionTimeout', severity: 'critical', description: 'Connection timed out while crawling' },
  { bit: 512, code: 'TooManyRedirects', severity: 'warning', description: 'Too many redirects encountered' },
  { bit: 1024, code: 'InvalidUrl', severity: 'warning', description: 'Invalid URL format' },
  { bit: 2048, code: 'NoIndex', severity: 'info', description: 'Excluded via noindex meta tag or header' },
  { bit: 4096, code: 'UnsupportedContentType', severity: 'warning', description: 'Unsupported content type' },
  { bit: 8192, code: 'DocumentTooLarge', severity: 'warning', description: 'Document exceeded maximum crawlable size' },
];

export function decodeCrawlIssuesBitmask(mask: number): DecodedCrawlIssue[] {
  if (!Number.isFinite(mask) || mask <= 0) return [];

  const decoded: DecodedCrawlIssue[] = [];
  let remaining = Math.trunc(mask);

  for (const flag of CRAWL_ISSUE_FLAGS) {
    if ((remaining & flag.bit) === flag.bit) {
      decoded.push({
        code: flag.code,
        bit: flag.bit,
        severity: flag.severity,
        description: flag.description,
      });
      remaining &= ~flag.bit;
    }
  }

  if (remaining > 0) {
    decoded.push({
      code: `UnknownFlag_${remaining}`,
      bit: remaining,
      severity: 'info',
      description: `Unmapped Bing CrawlIssues bitmask remainder (${remaining})`,
    });
  }

  return decoded;
}

/**
 * Formats an ISO date string (YYYY-MM-DD) for Bing API query parameters.
 */
export function formatDateOnly(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date: "${isoDate}". Expected YYYY-MM-DD or ISO-8601.`);
  }
  return parsed.toISOString().slice(0, 10);
}
