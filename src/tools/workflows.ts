import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  aggregateByKey,
  comparePeriods,
  filterRowsByDate,
  round,
  type DatedMetricRow,
} from '../analytics/query-engine.js';
import { decodeCrawlIssuesBitmask } from '../client/parsers.js';
import type {
  BlockedUrl,
  CrawlStat,
  FeedInfo,
  LinkDetailsResult,
  RankAndTrafficStat,
  UrlInfo,
  UrlSubmissionQuota,
  UrlTrafficInfo,
  UrlWithCrawlIssues,
} from '../client/types.js';
import {
  httpUrlSchema,
  isoDateSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseAiPerformanceCsvContent(
  csvText: string,
  limit = 30,
): {
  columns: string[];
  totalRows: number;
  numericTotals: Record<string, number>;
  topRows: Array<Record<string, string | number>>;
} {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    throw new Error('CSV file must contain a header row and at least one data row.');
  }

  const columns = parseCsvLine(lines[0]!);
  const rows: Array<Record<string, string | number>> = [];
  const numericTotals: Record<string, number> = {};

  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]!);
    const record: Record<string, string | number> = {};
    for (let c = 0; c < columns.length; c += 1) {
      const col = columns[c] || `col_${c}`;
      const rawVal = values[c] ?? '';
      const cleanedNum = rawVal.replace(/,/g, '').replace(/%$/, '');
      if (cleanedNum !== '' && !Number.isNaN(Number(cleanedNum)) && /^-?\d+(\.\d+)?$/.test(cleanedNum)) {
        const num = Number(cleanedNum);
        record[col] = num;
        numericTotals[col] = round((numericTotals[col] ?? 0) + num, 2);
      } else {
        record[col] = rawVal;
      }
    }
    rows.push(record);
  }

  // Sort by the most likely primary citation/count column if present
  const primaryCol = columns.find((c) => /citation|count|impression|click|share/i.test(c));
  const sorted = [...rows];
  if (primaryCol) {
    sorted.sort((a, b) => Number(b[primaryCol] ?? 0) - Number(a[primaryCol] ?? 0));
  }

  return {
    columns,
    totalRows: rows.length,
    numericTotals,
    topRows: sorted.slice(0, limit),
  };
}

export function registerWorkflowTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'seo_site_health_audit',
    title: 'SEO Site Health Audit (Composite)',
    description:
      'Runs a comprehensive technical & traffic health snapshot for a site in one call: recent traffic trend, crawl stats, decoded critical/warning crawl issues, sitemaps status, blocked URLs, and submission quota.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      days: z.number().int().min(7).max(180).default(28).describe('Lookback window in days for traffic trend.'),
    },
    handler: async ({ siteUrl, days }, { bing }) => {
      const [trafficRaw, crawlStatsRaw, crawlIssuesRaw, feeds, blockedUrls, quota] =
        await Promise.all([
          bing.get<RankAndTrafficStat[]>('GetRankAndTrafficStats', { siteUrl }).catch(() => []),
          bing.get<CrawlStat[]>('GetCrawlStats', { siteUrl }).catch(() => []),
          bing.get<UrlWithCrawlIssues[]>('GetCrawlIssues', { siteUrl }).catch(() => []),
          bing.get<FeedInfo[]>('GetFeeds', { siteUrl }).catch(() => []),
          bing.get<BlockedUrl[]>('GetBlockedUrls', { siteUrl }).catch(() => []),
          bing.get<UrlSubmissionQuota>('GetUrlSubmissionQuota', { siteUrl }).catch(() => null),
        ]);

      const sortedTraffic = [...(trafficRaw ?? [])].sort((a, b) =>
        String(b.Date ?? '').localeCompare(String(a.Date ?? '')),
      );
      const recentTraffic = sortedTraffic.slice(0, days);
      const prevTraffic = sortedTraffic.slice(days, days * 2);

      const recentClicks = recentTraffic.reduce((s, r) => s + r.Clicks, 0);
      const recentImpressions = recentTraffic.reduce((s, r) => s + r.Impressions, 0);
      const prevClicks = prevTraffic.reduce((s, r) => s + r.Clicks, 0);
      const prevImpressions = prevTraffic.reduce((s, r) => s + r.Impressions, 0);

      const sortedCrawl = [...(crawlStatsRaw ?? [])].sort((a, b) =>
        String(b.Date ?? '').localeCompare(String(a.Date ?? '')),
      );
      const latestCrawl = sortedCrawl[0] ?? null;

      const issueBreakdown: Record<string, number> = {};
      const criticalUrls: Array<{ url: string; httpCode: number; inLinks: number; issues: string[] }> = [];

      for (const item of crawlIssuesRaw ?? []) {
        const decoded = decodeCrawlIssuesBitmask(item.Issues);
        for (const d of decoded) {
          issueBreakdown[d.code] = (issueBreakdown[d.code] ?? 0) + 1;
        }
        if (decoded.some((d) => d.severity === 'critical')) {
          criticalUrls.push({
            url: item.Url,
            httpCode: item.HttpCode,
            inLinks: item.InLinks,
            issues: decoded.map((d) => d.code),
          });
        }
      }
      criticalUrls.sort((a, b) => b.inLinks - a.inLinks);

      const recommendations: string[] = [];
      if (criticalUrls.length > 0) {
        recommendations.push(
          `Fix ${criticalUrls.length} URL(s) with critical crawl issues (5xx/DNS/malware/timeout/important robots blocks) — prioritize high-inLink URLs first.`,
        );
      }
      if ((feeds ?? []).length === 0) {
        recommendations.push('No sitemaps/feeds submitted. Submit your XML sitemap via submit_feed.');
      }
      if (prevClicks > 0 && recentClicks < prevClicks * 0.85) {
        recommendations.push(
          `Clicks dropped by ${round(((prevClicks - recentClicks) / prevClicks) * 100, 1)}% compared to the previous ${days}-day window. Run seo_compare_periods to isolate affected queries and pages.`,
        );
      }

      return {
        siteUrl,
        windowDays: days,
        traffic: {
          recentClicks,
          recentImpressions,
          recentCtrPercent: recentImpressions > 0 ? round((recentClicks / recentImpressions) * 100, 2) : 0,
          previousWindowClicks: prevClicks,
          clicksChangePercent:
            prevClicks > 0 ? round(((recentClicks - prevClicks) / prevClicks) * 100, 1) : null,
          impressionsChangePercent:
            prevImpressions > 0
              ? round(((recentImpressions - prevImpressions) / prevImpressions) * 100, 1)
              : null,
        },
        crawling: {
          latestDate: latestCrawl?.Date ? latestCrawl.Date.slice(0, 10) : null,
          inIndex: latestCrawl?.InIndex ?? null,
          crawledPages: latestCrawl?.CrawledPages ?? null,
          crawlErrors: latestCrawl?.CrawlErrors ?? null,
          totalUrlsWithIssues: (crawlIssuesRaw ?? []).length,
          issueBreakdown,
          topCriticalIssues: criticalUrls.slice(0, 15),
        },
        sitemaps: {
          count: (feeds ?? []).length,
          items: (feeds ?? []).map((f) => ({
            url: f.Url,
            status: f.Status,
            urlCount: f.UrlCount,
            lastCrawled: f.LastCrawled,
          })),
        },
        blockedUrlsCount: (blockedUrls ?? []).length,
        urlSubmissionQuota: quota,
        recommendations,
      };
    },
  });

  registrar.register({
    name: 'seo_find_opportunities',
    title: 'Find SEO Quick-Win Opportunities',
    description:
      'Analyzes Bing query and page stats to find high-impact SEO quick wins: "Striking Distance" keywords (positions 4-15 with strong impressions) and "Low-CTR Top Rankings" (positions 1-5 with below-benchmark CTR).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      startDate: isoDateSchema.optional().describe('Optional start date YYYY-MM-DD.'),
      endDate: isoDateSchema.optional().describe('Optional end date YYYY-MM-DD.'),
      minImpressions: z.number().int().min(1).default(50).describe('Minimum impressions to qualify.'),
      lowCtrThresholdPercent: z
        .number()
        .min(0.1)
        .max(50)
        .default(3.0)
        .describe('CTR % threshold below which top-5 rankings are flagged for Title/Meta optimization.'),
      limit: z.number().int().min(1).max(100).default(20),
    },
    handler: async (
      { siteUrl, startDate, endDate, minImpressions, lowCtrThresholdPercent, limit },
      { bing },
    ) => {
      const [queryRows, pageRows] = await Promise.all([
        bing.get<DatedMetricRow[]>('GetQueryStats', { siteUrl }),
        bing.get<DatedMetricRow[]>('GetPageStats', { siteUrl }),
      ]);

      const aggQueries = aggregateByKey(filterRowsByDate(queryRows ?? [], startDate, endDate));
      const aggPages = aggregateByKey(filterRowsByDate(pageRows ?? [], startDate, endDate));

      const strikingDistanceQueries = aggQueries
        .filter(
          (q) =>
            q.impressions >= minImpressions &&
            q.avgImpressionPosition !== null &&
            q.avgImpressionPosition >= 4 &&
            q.avgImpressionPosition <= 15,
        )
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, limit);

      const lowCtrTopQueries = aggQueries
        .filter(
          (q) =>
            q.impressions >= minImpressions &&
            q.avgImpressionPosition !== null &&
            q.avgImpressionPosition <= 5 &&
            q.ctr < lowCtrThresholdPercent,
        )
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, limit);

      const lowCtrTopPages = aggPages
        .filter(
          (p) =>
            p.impressions >= minImpressions &&
            p.avgImpressionPosition !== null &&
            p.avgImpressionPosition <= 5 &&
            p.ctr < lowCtrThresholdPercent,
        )
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, limit);

      return {
        siteUrl,
        criteria: { startDate: startDate ?? null, endDate: endDate ?? null, minImpressions, lowCtrThresholdPercent },
        strikingDistanceQueries,
        lowCtrTopQueries,
        lowCtrTopPages,
      };
    },
  });

  registrar.register({
    name: 'seo_compare_periods',
    title: 'Compare Two Time Periods (Winners & Losers)',
    description:
      'Compares Bing Search performance between two date windows (current vs. previous) for either queries or landing pages — identifying top winners, losers, new entries, and lost rankings.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      dimension: z.enum(['queries', 'pages']).default('queries').describe('Compare by search queries or landing pages.'),
      currentStart: isoDateSchema.describe('Current period start (YYYY-MM-DD).'),
      currentEnd: isoDateSchema.describe('Current period end (YYYY-MM-DD).'),
      previousStart: isoDateSchema.describe('Previous comparison period start (YYYY-MM-DD).'),
      previousEnd: isoDateSchema.describe('Previous comparison period end (YYYY-MM-DD).'),
      topN: z.number().int().min(1).max(100).default(15),
    },
    handler: async (
      { siteUrl, dimension, currentStart, currentEnd, previousStart, previousEnd, topN },
      { bing },
    ) => {
      const method = dimension === 'pages' ? 'GetPageStats' : 'GetQueryStats';
      const rows = (await bing.get<DatedMetricRow[]>(method, { siteUrl })) ?? [];
      return {
        siteUrl,
        dimension,
        periods: {
          current: { start: currentStart, end: currentEnd },
          previous: { start: previousStart, end: previousEnd },
        },
        ...comparePeriods(rows, currentStart, currentEnd, previousStart, previousEnd, topN),
      };
    },
  });

  registrar.register({
    name: 'seo_inspect_url_full',
    title: 'Full URL Inspection (Composite)',
    description:
      'Inspects a single URL across index info, traffic, top search queries, backlinks, crawl issues, and blocked URL status in a single call.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Full URL on the verified site to inspect.'),
      topQueriesLimit: z.number().int().min(1).max(100).default(15),
    },
    handler: async ({ siteUrl, url, topQueriesLimit }, { bing }) => {
      const [urlInfo, trafficInfo, pageQueriesRaw, backlinks, crawlIssuesRaw, blockedUrls] =
        await Promise.all([
          bing.get<UrlInfo>('GetUrlInfo', { siteUrl, url }).catch(() => null),
          bing.get<UrlTrafficInfo>('GetUrlTrafficInfo', { siteUrl, url }).catch(() => null),
          bing.get<DatedMetricRow[]>('GetPageQueryStats', { siteUrl, page: url }).catch(() => []),
          bing.get<LinkDetailsResult>('GetUrlLinks', { siteUrl, link: url, page: 0 }).catch(() => null),
          bing.get<UrlWithCrawlIssues[]>('GetCrawlIssues', { siteUrl }).catch(() => []),
          bing.get<BlockedUrl[]>('GetBlockedUrls', { siteUrl }).catch(() => []),
        ]);

      const normalizedTarget = url.toLowerCase();
      const matchingCrawlIssue = (crawlIssuesRaw ?? []).find(
        (i) => i.Url?.toLowerCase() === normalizedTarget,
      );
      const isBlocked = (blockedUrls ?? []).some((b) =>
        normalizedTarget.startsWith(String(b.Url ?? '').toLowerCase()),
      );

      const topQueries = aggregateByKey(pageQueriesRaw ?? [])
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, topQueriesLimit);

      return {
        siteUrl,
        url,
        indexInfo: urlInfo,
        trafficInfo,
        isBlockedInBing: isBlocked,
        crawlIssue: matchingCrawlIssue
          ? {
              httpCode: matchingCrawlIssue.HttpCode,
              inLinks: matchingCrawlIssue.InLinks,
              decodedIssues: decodeCrawlIssuesBitmask(matchingCrawlIssue.Issues),
            }
          : null,
        topQueries,
        backlinksSample: backlinks,
      };
    },
  });

  registrar.register({
    name: 'analyze_ai_performance_csv',
    title: 'Analyze Exported AI Performance CSV (Local & ToS-Compliant)',
    description:
      'Parses a local CSV file manually exported from the Bing Webmaster Tools AI Performance dashboard (Citations, Grounding Queries, Cited Pages). 100% local and ToS-compliant (zero scraping). Provide either filePath or raw csvContent.',
    tier: 'readonly',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      filePath: z
        .string()
        .optional()
        .describe('Absolute path to a local .csv file exported from Bing Webmaster Tools AI Performance.'),
      csvContent: z
        .string()
        .optional()
        .describe('Raw CSV text content if pasting directly instead of reading from disk.'),
      limit: z.number().int().min(1).max(200).default(30).describe('Max top rows to return.'),
    },
    handler: async ({ filePath, csvContent, limit }) => {
      if (!filePath && !csvContent) {
        throw new Error('Provide either "filePath" (a local .csv file) or "csvContent".');
      }
      let text = csvContent ?? '';
      let resolvedPath: string | null = null;
      if (filePath) {
        resolvedPath = resolve(filePath);
        if (!resolvedPath.toLowerCase().endsWith('.csv')) {
          throw new Error('Only .csv files are supported by analyze_ai_performance_csv.');
        }
        text = await readFile(resolvedPath, 'utf8');
      }

      const parsed = parseAiPerformanceCsvContent(text, limit);
      return {
        source: resolvedPath ?? 'inline_csv',
        note: 'Parsed locally from official user-exported CSV. Microsoft does not yet expose a public AI Performance API.',
        ...parsed,
      };
    },
  });
}
