import { z } from 'zod';
import { filterRowsByDate } from '../analytics/query-engine.js';
import { decodeCrawlIssuesBitmask } from '../client/parsers.js';
import type {
  CrawlSettings,
  CrawlStat,
  FetchedUrl,
  FetchedUrlDetails,
  UrlWithCrawlIssues,
} from '../client/types.js';
import { assertUrlBelongsToSite } from '../security.js';
import {
  httpUrlSchema,
  isoDateSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

export function registerCrawlingTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_crawl_stats',
    title: 'Get Crawl Stats',
    description:
      'Retrieves Bingbot crawl statistics over time (crawled pages, crawl errors, indexed pages, HTTP 2xx/3xx/4xx/5xx counts).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      startDate: isoDateSchema.optional().describe('Local filter: start date YYYY-MM-DD.'),
      endDate: isoDateSchema.optional().describe('Local filter: end date YYYY-MM-DD.'),
      limit: z.number().int().min(1).max(365).default(60).describe('Max days to return (most recent first).'),
    },
    handler: async ({ siteUrl, startDate, endDate, limit }, { bing }) => {
      const raw = (await bing.get<CrawlStat[]>('GetCrawlStats', { siteUrl })) ?? [];
      const filtered = filterRowsByDate(raw, startDate, endDate).sort((a, b) =>
        String(b.Date ?? '').localeCompare(String(a.Date ?? '')),
      );
      const sliced = filtered.slice(0, limit);
      const latest = sliced[0] ?? null;

      return {
        siteUrl,
        summary: {
          totalDaysInHistory: raw.length,
          returnedDays: sliced.length,
          latestDate: latest?.Date ? latest.Date.slice(0, 10) : null,
          latestInIndex: latest?.InIndex ?? null,
          latestCrawledPages: latest?.CrawledPages ?? null,
          latestCrawlErrors: latest?.CrawlErrors ?? null,
        },
        stats: sliced,
      };
    },
  });

  registrar.register({
    name: 'get_crawl_issues',
    title: 'Get Crawl Issues (Bitmask Decoded)',
    description:
      'Retrieves URLs with crawl errors and automatically decodes Bing CrawlIssues bitmask flags into readable error codes and severities.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      severity: z
        .enum(['critical', 'warning', 'info'])
        .optional()
        .describe('Filter to URLs having at least one issue of this severity.'),
      issueCode: z
        .string()
        .optional()
        .describe('Filter to a specific decoded issue code (e.g. "Code5xx", "Code4xx", "BlockedByRobotsTxt").'),
      limit: z.number().int().min(1).max(500).default(50),
      offset: z.number().int().min(0).default(0),
    },
    handler: async ({ siteUrl, severity, issueCode, limit, offset }, { bing }) => {
      const raw = (await bing.get<UrlWithCrawlIssues[]>('GetCrawlIssues', { siteUrl })) ?? [];

      const issueCounts: Record<string, number> = {};
      let enriched = raw.map((item) => {
        const decoded = decodeCrawlIssuesBitmask(item.Issues);
        for (const d of decoded) {
          issueCounts[d.code] = (issueCounts[d.code] ?? 0) + 1;
        }
        return {
          ...item,
          DecodedIssues: decoded,
        };
      });

      if (severity) {
        enriched = enriched.filter((item) =>
          item.DecodedIssues.some((d) => d.severity === severity),
        );
      }
      if (issueCode) {
        const target = issueCode.toLowerCase();
        enriched = enriched.filter((item) =>
          item.DecodedIssues.some((d) => d.code.toLowerCase() === target),
        );
      }

      // Prioritize highest inLinks (most important broken pages first)
      enriched.sort((a, b) => (b.InLinks ?? 0) - (a.InLinks ?? 0));
      const sliced = enriched.slice(offset, offset + limit);

      return {
        siteUrl,
        summary: {
          totalUrlsWithIssues: raw.length,
          matchedUrls: enriched.length,
          returnedUrls: sliced.length,
          issueBreakdown: issueCounts,
        },
        issues: sliced,
        pagination: {
          limit,
          offset,
          hasMore: offset + sliced.length < enriched.length,
        },
      };
    },
  });

  registrar.register({
    name: 'get_crawl_settings',
    title: 'Get Crawl Settings',
    description: 'Retrieves current Bingbot crawl rate and crawl boost settings for a site.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const settings = await bing.get<CrawlSettings>('GetCrawlSettings', { siteUrl });
      return { siteUrl, settings };
    },
  });

  registrar.register({
    name: 'save_crawl_settings',
    title: 'Save Crawl Settings',
    description:
      'Updates Bingbot hourly crawl rate (24-element array of values 1-10) and crawl boost settings. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      crawlRate: z
        .array(z.number().int().min(1).max(10))
        .length(24)
        .describe('24 hourly crawl rate values (1 = slowest, 10 = fastest).'),
      crawlBoostEnabled: z.boolean().default(false),
    },
    handler: async ({ siteUrl, crawlRate, crawlBoostEnabled }, { bing }) => {
      await bing.post('SaveCrawlSettings', {
        siteUrl,
        crawlSettings: {
          CrawlRate: crawlRate,
          CrawlBoostEnabled: crawlBoostEnabled,
        },
      });
      return { status: 'crawl_settings_saved', siteUrl, crawlBoostEnabled };
    },
  });

  registrar.register({
    name: 'fetch_url',
    title: 'Fetch URL as Bingbot',
    description:
      'Requests Bingbot to fetch a specific URL on your verified site immediately for diagnostics. Requires submit or full mode.',
    tier: 'submit',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('URL on the verified site to fetch.'),
    },
    handler: async ({ siteUrl, url }, { bing }) => {
      assertUrlBelongsToSite(url, siteUrl);
      await bing.post('FetchUrl', { siteUrl, url });
      return {
        status: 'fetch_requested',
        siteUrl,
        url,
        nextStep: 'Check status via get_fetched_urls and inspect response via get_fetched_url_details.',
      };
    },
  });

  registrar.register({
    name: 'get_fetched_urls',
    title: 'Get Fetched URLs',
    description: 'Lists URLs previously requested via Fetch as Bingbot and their fetch status.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const urls = (await bing.get<FetchedUrl[]>('GetFetchedUrls', { siteUrl })) ?? [];
      return { siteUrl, count: Array.isArray(urls) ? urls.length : 0, fetchedUrls: urls };
    },
  });

  registrar.register({
    name: 'get_fetched_url_details',
    title: 'Get Fetched URL Details',
    description:
      'Retrieves the HTTP headers and fetched HTML document (optionally truncated to protect context) for a fetched URL.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('URL previously fetched via fetch_url.'),
      maxDocumentChars: z
        .number()
        .int()
        .min(0)
        .max(50000)
        .default(4000)
        .describe('Max characters of raw HTML Document to return (default 4000, 0 to omit document body).'),
    },
    handler: async ({ siteUrl, url, maxDocumentChars }, { bing }) => {
      const details = await bing.get<FetchedUrlDetails>('GetFetchedUrlDetails', { siteUrl, url });
      if (!details) return { siteUrl, url, details: null };

      const fullLength = typeof details.Document === 'string' ? details.Document.length : 0;
      const truncated = fullLength > maxDocumentChars;
      const doc =
        typeof details.Document === 'string'
          ? maxDocumentChars === 0
            ? ''
            : details.Document.slice(0, maxDocumentChars)
          : '';

      return {
        siteUrl,
        url,
        details: {
          ...details,
          Document: doc,
          DocumentTruncated: truncated,
          DocumentTotalChars: fullLength,
        },
      };
    },
  });
}
