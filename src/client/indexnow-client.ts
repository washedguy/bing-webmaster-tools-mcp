import type { AppConfig } from '../config.js';
import {
  INDEXNOW_API_URL,
  assertHttpUrl,
  assertPinnedIndexNowUrl,
  sanitizeSecrets,
} from '../security.js';

export interface IndexNowResult {
  success: boolean;
  statusCode: number;
  message: string;
  host: string;
  submittedCount: number;
}

export class IndexNowClient {
  private readonly apiKey?: string;
  private readonly keyLocation?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, fetchImpl?: typeof fetch) {
    this.apiKey = config.indexNowApiKey;
    this.keyLocation = config.indexNowKeyLocation;
    this.timeoutMs = config.timeoutMs;
    this.fetchImpl = fetchImpl ?? globalThis.fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async submitUrls(host: string, urls: string[], keyLocationOverride?: string): Promise<IndexNowResult> {
    if (!this.apiKey) {
      throw new Error(
        'IndexNow is not configured. Steps to enable: (1) Run `generate_indexnow_key` (or `openssl rand -hex 16`), (2) Host `https://<your-domain>/<KEY>.txt` containing only `<KEY>`, (3) Set `INDEXNOW_API_KEY=<KEY>` and `BING_MCP_MODE=submit` in your MCP config. Call `get_setup_guide` with topic="indexnow" for full instructions.',
      );
    }

    if (urls.length === 0) {
      throw new Error('At least one URL is required for IndexNow submission.');
    }
    if (urls.length > 10000) {
      throw new Error('IndexNow allows at most 10,000 URLs per batch request.');
    }

    const normalizedHost = host.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    for (const u of urls) {
      const parsed = assertHttpUrl(u, 'url');
      if (parsed.hostname.toLowerCase() !== normalizedHost) {
        throw new Error(
          `IndexNow URL host mismatch: "${parsed.hostname}" does not match host "${normalizedHost}".`,
        );
      }
    }

    const endpoint = new URL(INDEXNOW_API_URL);
    assertPinnedIndexNowUrl(endpoint);

    const payload: Record<string, unknown> = {
      host: normalizedHost,
      key: this.apiKey,
      urlList: urls,
    };

    const resolvedKeyLocation = keyLocationOverride ?? this.keyLocation;
    if (resolvedKeyLocation) {
      assertHttpUrl(resolvedKeyLocation, 'keyLocation');
      payload.keyLocation = resolvedKeyLocation;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(endpoint.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const statusMessages: Record<number, string> = {
        200: 'URLs submitted successfully (OK).',
        202: 'URLs accepted for processing (key validation pending).',
        400: 'Bad request: invalid format.',
        403: 'Forbidden: IndexNow key is invalid or key file not found on host.',
        422: 'Unprocessable entity: URLs do not belong to host or key does not match schema.',
        429: 'Too many requests: rate limited by IndexNow.',
      };

      const bodyText = await response.text().catch(() => '');
      const message =
        statusMessages[response.status] ??
        `IndexNow responded with HTTP ${response.status}${bodyText ? `: ${sanitizeSecrets(bodyText.slice(0, 200), [this.apiKey])}` : ''}`;

      return {
        success: response.status === 200 || response.status === 202,
        statusCode: response.status,
        message,
        host: normalizedHost,
        submittedCount: urls.length,
      };
    } catch (err) {
      const safe = sanitizeSecrets(
        err instanceof Error ? err.message : String(err),
        [this.apiKey],
      );
      throw new Error(`IndexNow submission failed: ${safe}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
