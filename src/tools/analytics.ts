import { z } from 'zod';
import {
  filterRowsByDate,
  queryAnalyticsRows,
  round,
  type DatedMetricRow,
} from '../analytics/query-engine.js';
import type { RankAndTrafficStat } from '../client/types.js';
import {
  httpUrlSchema,
  isoDateSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

const analyticsFilterParams = {
  startDate: isoDateSchema.optional().describe('Filter rows on or after YYYY-MM-DD (applied locally).'),
  endDate: isoDateSchema.optional().describe('Filter rows on or before YYYY-MM-DD (applied locally).'),
  contains: z.string().optional().describe('Case-insensitive substring filter on query or URL.'),
  prefix: z.string().optional().describe('Case-insensitive prefix filter on query or URL.'),
  minImpressions: z.number().int().min(0).optional().describe('Minimum impressions threshold.'),
  minClicks: z.number().int().min(0).optional().describe('Minimum clicks threshold.'),
  aggregate: z
    .boolean()
    .default(true)
    .describe('Aggregate daily rows by query/page (true, default) or return raw daily rows (false).'),
  sortBy: z
    .enum(['clicks', 'impressions', 'ctr', 'avgImpressionPosition', 'avgClickPosition', 'date'])
    .optional()
    .describe('Field to sort results by.'),
  order: z.enum(['asc', 'desc']).default('desc').describe('Sort direction.'),
  limit: z.number().int().min(1).max(500).default(50).describe('Max rows to return (default 50, max 500).'),
  offset: z.number().int().min(0).default(0).describe('Pagination offset.'),
};

export function registerAnalyticsTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_rank_and_traffic_stats',
    title: 'Get Rank & Traffic Stats',
    description:
      'Retrieves daily site-wide clicks, impressions, and computed CTR from Bing Search, with optional local date filtering and totals summary.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      startDate: isoDateSchema.optional().describe('Start date YYYY-MM-DD (local filter).'),
      endDate: isoDateSchema.optional().describe('End date YYYY-MM-DD (local filter).'),
      limit: z.number().int().min(1).max(365).default(90).describe('Max days to return (most recent first).'),
    },
    handler: async ({ siteUrl, startDate, endDate, limit }, { bing }) => {
      const raw = (await bing.get<RankAndTrafficStat[]>('GetRankAndTrafficStats', { siteUrl })) ?? [];
      const filtered = filterRowsByDate(raw, startDate, endDate).sort((a, b) =>
        String(b.Date ?? '').localeCompare(String(a.Date ?? '')),
      );
      const sliced = filtered.slice(0, limit).map((r) => ({
        date: r.Date ? r.Date.slice(0, 10) : null,
        clicks: r.Clicks,
        impressions: r.Impressions,
        ctrPercent: r.Impressions > 0 ? round((r.Clicks / r.Impressions) * 100, 2) : 0,
      }));
      const totalClicks = filtered.reduce((s, r) => s + r.Clicks, 0);
      const totalImpressions = filtered.reduce((s, r) => s + r.Impressions, 0);

      return {
        siteUrl,
        summary: {
          totalDaysInHistory: raw.length,
          matchedDays: filtered.length,
          returnedDays: sliced.length,
          totalClicks,
          totalImpressions,
          avgCtrPercent: totalImpressions > 0 ? round((totalClicks / totalImpressions) * 100, 2) : 0,
        },
        daily: sliced,
      };
    },
  });

  registrar.register({
    name: 'get_query_stats',
    title: 'Get Search Query Stats',
    description:
      'Retrieves search query performance (clicks, impressions, CTR, avg positions). Supports local date-range filtering, aggregation, sorting, and pagination to prevent context bloat.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      ...analyticsFilterParams,
    },
    handler: async ({ siteUrl, ...filters }, { bing }) => {
      const rows = (await bing.get<DatedMetricRow[]>('GetQueryStats', { siteUrl })) ?? [];
      return { siteUrl, ...queryAnalyticsRows(rows, filters) };
    },
  });

  registrar.register({
    name: 'get_query_traffic_stats',
    title: 'Get Single Query Traffic Stats',
    description: 'Retrieves historical daily clicks, impressions, and positions for one specific search query.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      query: z.string().min(1).describe('Exact search query to inspect.'),
      startDate: isoDateSchema.optional(),
      endDate: isoDateSchema.optional(),
      limit: z.number().int().min(1).max(365).default(90),
    },
    handler: async ({ siteUrl, query, startDate, endDate, limit }, { bing }) => {
      const rows = (await bing.get<DatedMetricRow[]>('GetQueryTrafficStats', { siteUrl, query })) ?? [];
      return {
        siteUrl,
        query,
        ...queryAnalyticsRows(rows, { startDate, endDate, limit, aggregate: false, sortBy: 'date' }),
      };
    },
  });

  registrar.register({
    name: 'get_page_stats',
    title: 'Get Landing Page Stats',
    description:
      'Retrieves landing page performance (clicks, impressions, CTR, avg positions) with local date-range filtering, aggregation, sorting, and pagination.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      ...analyticsFilterParams,
    },
    handler: async ({ siteUrl, ...filters }, { bing }) => {
      const rows = (await bing.get<DatedMetricRow[]>('GetPageStats', { siteUrl })) ?? [];
      return { siteUrl, ...queryAnalyticsRows(rows, filters) };
    },
  });

  registrar.register({
    name: 'get_page_query_stats',
    title: 'Get Queries for a Specific Page',
    description: 'Retrieves search queries driving traffic to one specific landing page URL.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      page: httpUrlSchema.describe('Full landing page URL to inspect.'),
      ...analyticsFilterParams,
    },
    handler: async ({ siteUrl, page, ...filters }, { bing }) => {
      const rows = (await bing.get<DatedMetricRow[]>('GetPageQueryStats', { siteUrl, page })) ?? [];
      return { siteUrl, page, ...queryAnalyticsRows(rows, filters) };
    },
  });

  registrar.register({
    name: 'get_query_page_stats',
    title: 'Get Pages for a Specific Query',
    description: 'Retrieves landing pages ranking for a specific search query (great for detecting cannibalization).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      query: z.string().min(1).describe('Search query to inspect.'),
      ...analyticsFilterParams,
    },
    handler: async ({ siteUrl, query, ...filters }, { bing }) => {
      const rows = (await bing.get<DatedMetricRow[]>('GetQueryPageStats', { siteUrl, query })) ?? [];
      return { siteUrl, query, ...queryAnalyticsRows(rows, filters) };
    },
  });

  registrar.register({
    name: 'get_query_page_detail_stats',
    title: 'Get Query + Page Detailed Stats',
    description: 'Retrieves detailed daily performance metrics for a specific (query, page) pair.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      query: z.string().min(1),
      page: httpUrlSchema,
      startDate: isoDateSchema.optional(),
      endDate: isoDateSchema.optional(),
      limit: z.number().int().min(1).max(365).default(90),
    },
    handler: async ({ siteUrl, query, page, startDate, endDate, limit }, { bing }) => {
      const rows =
        (await bing.get<DatedMetricRow[]>('GetQueryPageDetailStats', { siteUrl, query, page })) ?? [];
      return {
        siteUrl,
        query,
        page,
        ...queryAnalyticsRows(rows, { startDate, endDate, limit, aggregate: false, sortBy: 'date' }),
      };
    },
  });
}
