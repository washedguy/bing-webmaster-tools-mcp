import type { AppConfig } from '../config.js';
import {
  BING_API_BASE,
  SafeLogger,
  assertPinnedBingUrl,
  sanitizeSecrets,
} from '../security.js';
import { normalizeBingResponse } from './parsers.js';

export class BingApiError extends Error {
  readonly statusCode?: number;
  readonly bingErrorCode?: string;
  readonly retryable: boolean;

  constructor(
    message: string,
    options?: { statusCode?: number; bingErrorCode?: string; retryable?: boolean },
  ) {
    super(message);
    this.name = 'BingApiError';
    this.statusCode = options?.statusCode;
    this.bingErrorCode = options?.bingErrorCode;
    this.retryable = options?.retryable ?? false;
  }
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

class ConcurrencySemaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

const RETRYABLE_BING_CODES = new Set(['ThrottleUser', 'ThrottleHost', 'UnexpectedError', 'BING_UNAVAILABLE']);
const NON_RETRYABLE_BING_CODES = new Set([
  'InvalidApiKey',
  'NotAuthorized',
  'InvalidParameter',
  'QuotaExceeded',
  'BING_QUOTA_EXCEEDED',
  'SiteNotFound',
]);

export interface BingClientOptions {
  fetchImpl?: typeof fetch;
  logger?: SafeLogger;
}

export class BingWebmasterClient {
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly dedupeTtlMs: number;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: SafeLogger;
  // Strictly ephemeral in-memory deduplication (never persisted to disk, disabled by default)
  private readonly memoryCache = new Map<string, CacheEntry>();

  constructor(config: AppConfig, options?: BingClientOptions) {
    this.apiKey = config.bingApiKey;
    this.timeoutMs = config.timeoutMs;
    this.dedupeTtlMs = config.dedupeTtlSeconds * 1000;
    this.semaphore = new ConcurrencySemaphore(config.maxConcurrency);
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
    this.logger = options?.logger ?? new SafeLogger([config.bingApiKey, config.indexNowApiKey]);
  }

  async get<T>(
    method: string,
    params: Record<string, string | number | boolean | undefined> = {},
  ): Promise<T> {
    const cacheKey = this.dedupeTtlMs > 0 ? this.buildCacheKey(method, params) : null;
    if (cacheKey) {
      const cached = this.memoryCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value as T;
      }
      if (cached) this.memoryCache.delete(cacheKey);
    }

    const url = new URL(`${BING_API_BASE}${encodeURIComponent(method)}`);
    url.searchParams.set('apikey', this.apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) {
        url.searchParams.set(k, String(v));
      }
    }
    assertPinnedBingUrl(url);

    const data = await this.executeWithRetry<T>(method, url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });

    if (cacheKey) {
      this.pruneCache();
      this.memoryCache.set(cacheKey, {
        expiresAt: Date.now() + this.dedupeTtlMs,
        value: data,
      });
    }

    return data;
  }

  async post<T>(method: string, body: Record<string, unknown>): Promise<T> {
    const url = new URL(`${BING_API_BASE}${encodeURIComponent(method)}`);
    url.searchParams.set('apikey', this.apiKey);
    assertPinnedBingUrl(url);

    // Clear ephemeral cache on any write operation so subsequent reads stay fresh
    this.memoryCache.clear();

    return this.executeWithRetry<T>(method, url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(body),
    });
  }

  private async executeWithRetry<T>(
    method: string,
    url: URL,
    init: RequestInit,
  ): Promise<T> {
    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await this.semaphore.acquire();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
          const response = await this.fetchImpl(url.toString(), {
            ...init,
            signal: controller.signal,
          });
          const rawText = await response.text();
          let parsed: unknown = null;
          if (rawText.trim().length > 0) {
            try {
              parsed = JSON.parse(rawText);
            } catch {
              parsed = rawText;
            }
          }

          if (!response.ok) {
            const err = this.buildHttpError(method, response.status, parsed, rawText);
            if (err.retryable && attempt < maxAttempts) {
              lastError = err;
            } else {
              throw err;
            }
          } else {
            return normalizeBingResponse<T>(parsed);
          }
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        if (err instanceof BingApiError) {
          if (!err.retryable || attempt >= maxAttempts) {
            throw err;
          }
          lastError = err;
        } else {
          const isAbort = err instanceof Error && err.name === 'AbortError';
          const safeMsg = sanitizeSecrets(
            err instanceof Error ? err.message : String(err),
            [this.apiKey],
          );
          const wrapped = new BingApiError(
            isAbort
              ? `Bing API request "${method}" timed out after ${this.timeoutMs}ms`
              : `Bing API network error on "${method}": ${safeMsg}`,
            { retryable: true },
          );
          if (attempt >= maxAttempts) {
            throw wrapped;
          }
          lastError = wrapped;
        }
      } finally {
        this.semaphore.release();
      }

      const backoffMs = Math.min(4000, 400 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150);
      this.logger.warn(`Retrying Bing API "${method}" (attempt ${attempt + 1}/${maxAttempts}) in ${backoffMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }

    throw lastError instanceof Error
      ? lastError
      : new BingApiError(`Bing API request "${method}" failed after retries.`);
  }

  private buildHttpError(
    method: string,
    status: number,
    parsed: unknown,
    rawText: string,
  ): BingApiError {
    let bingErrorCode: string | undefined;
    let detail = '';

    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.ErrorCode === 'string' || typeof obj.ErrorCode === 'number') {
        bingErrorCode = String(obj.ErrorCode);
      }
      if (typeof obj.Message === 'string') {
        detail = obj.Message;
      } else if (typeof obj.message === 'string') {
        detail = obj.message;
      }
    }

    if (!detail && rawText) {
      detail = rawText.slice(0, 300);
    }

    const safeDetail = sanitizeSecrets(detail, [this.apiKey]);
    const isExplicitNonRetryable =
      (bingErrorCode !== undefined && NON_RETRYABLE_BING_CODES.has(bingErrorCode)) ||
      status === 400 ||
      status === 401 ||
      status === 403 ||
      status === 404;

    const retryable =
      !isExplicitNonRetryable &&
      (status === 429 ||
        status >= 500 ||
        (bingErrorCode !== undefined && RETRYABLE_BING_CODES.has(bingErrorCode)));

    const codeSuffix = bingErrorCode ? ` [${bingErrorCode}]` : '';
    const throttleHint =
      status === 429 || bingErrorCode === 'ThrottleUser' || bingErrorCode === 'ThrottleHost'
        ? ' Hint: Bing rate-limited this request. Avoid rapid per-URL loops (e.g. get_url_info) and prefer aggregate endpoints like get_crawl_stats or get_page_stats.'
        : '';
    const msg = `Bing API "${method}" failed with HTTP ${status}${codeSuffix}${safeDetail ? `: ${safeDetail}` : ''}${throttleHint}`;

    return new BingApiError(msg, {
      statusCode: status,
      bingErrorCode,
      retryable,
    });
  }

  private buildCacheKey(
    method: string,
    params: Record<string, string | number | boolean | undefined>,
  ): string {
    const sorted = Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `${method}:${JSON.stringify(sorted)}`;
  }

  private pruneCache(): void {
    const now = Date.now();
    for (const [key, entry] of this.memoryCache.entries()) {
      if (entry.expiresAt <= now) {
        this.memoryCache.delete(key);
      }
    }
    if (this.memoryCache.size > 100) {
      const oldestKey = this.memoryCache.keys().next().value;
      if (oldestKey) this.memoryCache.delete(oldestKey);
    }
  }
}
