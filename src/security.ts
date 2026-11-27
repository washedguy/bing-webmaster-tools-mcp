import type { SafetyMode, SafetyTier } from './config.js';

export const BING_API_BASE = 'https://ssl.bing.com/webmaster/api.svc/json/';
export const INDEXNOW_API_URL = 'https://api.indexnow.org/indexnow';

const TIER_LEVEL: Record<SafetyTier, number> = {
  readonly: 0,
  submit: 1,
  full: 2,
};

export function isToolAllowedInMode(tier: SafetyTier, mode: SafetyMode): boolean {
  return TIER_LEVEL[tier] <= TIER_LEVEL[mode];
}

export function assertPinnedBingUrl(url: URL): void {
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'ssl.bing.com' ||
    !url.pathname.startsWith('/webmaster/api.svc/json/')
  ) {
    throw new Error(
      `Blocked outbound request: host/path not allowed (${url.origin}${url.pathname}). Only https://ssl.bing.com/webmaster/api.svc/json/* is permitted.`,
    );
  }
}

export function assertPinnedIndexNowUrl(url: URL): void {
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'api.indexnow.org' ||
    url.pathname !== '/indexnow'
  ) {
    throw new Error(
      `Blocked outbound request: host/path not allowed (${url.origin}${url.pathname}). Only https://api.indexnow.org/indexnow is permitted.`,
    );
  }
}

export function assertHttpUrl(value: string, fieldName = 'url'): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid ${fieldName}: "${value}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${fieldName}: only http:// and https:// URLs are allowed.`);
  }
  return parsed;
}

export function assertUrlBelongsToSite(url: string, siteUrl: string): void {
  const target = assertHttpUrl(url, 'url');
  const site = assertHttpUrl(siteUrl, 'siteUrl');

  const targetHost = target.hostname.toLowerCase();
  const siteHost = site.hostname.toLowerCase();

  const matchesExact = targetHost === siteHost;
  const matchesSubdomain = targetHost.endsWith(`.${siteHost}`);
  const matchesWwwVariant =
    targetHost === `www.${siteHost}` || `www.${targetHost}` === siteHost;

  if (!matchesExact && !matchesSubdomain && !matchesWwwVariant) {
    throw new Error(
      `URL host mismatch: "${target.hostname}" does not belong to site "${site.hostname}".`,
    );
  }
}

export function sanitizeSecrets(input: string, secrets: readonly (string | undefined)[] = []): string {
  let output = input;

  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      output = output.split(secret).join('***REDACTED***');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret) {
        output = output.split(encoded).join('***REDACTED***');
      }
    }
  }

  output = output.replace(/([?&]apikey=)[^&\s"']+/gi, '$1***REDACTED***');
  output = output.replace(/([?&]key=)[^&\s"']+/gi, '$1***REDACTED***');
  output = output.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***REDACTED***');

  return output;
}

export class SafeLogger {
  private readonly secrets: string[];

  constructor(secrets: readonly (string | undefined)[] = []) {
    this.secrets = secrets.filter((s): s is string => Boolean(s));
  }

  private write(level: 'INFO' | 'WARN' | 'ERROR', message: string, meta?: unknown): void {
    const safeMsg = sanitizeSecrets(message, this.secrets);
    let line = `[${new Date().toISOString()}] [${level}] ${safeMsg}`;
    if (meta !== undefined) {
      try {
        line += ` ${sanitizeSecrets(JSON.stringify(meta), this.secrets)}`;
      } catch {
        line += ' [unserializable meta]';
      }
    }
    process.stderr.write(`${line}\n`);
  }

  info(message: string, meta?: unknown): void {
    this.write('INFO', message, meta);
  }

  warn(message: string, meta?: unknown): void {
    this.write('WARN', message, meta);
  }

  error(message: string, meta?: unknown): void {
    this.write('ERROR', message, meta);
  }
}
