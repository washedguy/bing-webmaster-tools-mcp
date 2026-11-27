import { z } from 'zod';
import { formatDateOnly } from '../client/parsers.js';
import type { KeywordStat } from '../client/types.js';
import { isoDateSchema, type ToolRegistrar } from './registry.js';

export function registerKeywordTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_keyword',
    title: 'Get Keyword Data',
    description:
      'Retrieves Bing keyword impressions data for a specific keyword, country, language, and date range.',
    tier: 'readonly',
    inputSchema: {
      q: z.string().min(1).describe('Keyword phrase to research.'),
      country: z
        .string()
        .default('')
        .describe('Two-letter ISO country code (e.g. "DE", "US") or empty for worldwide.'),
      language: z
        .string()
        .default('')
        .describe('Language code (e.g. "de-DE", "en-US") or empty for all languages.'),
      startDate: isoDateSchema.describe('Start date in YYYY-MM-DD format.'),
      endDate: isoDateSchema.describe('End date in YYYY-MM-DD format.'),
    },
    handler: async ({ q, country, language, startDate, endDate }, { bing }) => {
      const data = await bing.get<KeywordStat>('GetKeyword', {
        q,
        country,
        language,
        startDate: formatDateOnly(startDate),
        endDate: formatDateOnly(endDate),
      });
      return { query: q, country, language, startDate, endDate, data };
    },
  });

  registrar.register({
    name: 'get_keyword_stats',
    title: 'Get Keyword Historical Stats',
    description:
      'Retrieves historical Bing search impression trends for a keyword by country and language.',
    tier: 'readonly',
    inputSchema: {
      q: z.string().min(1).describe('Keyword phrase.'),
      country: z.string().default('').describe('Two-letter ISO country code (e.g. "DE", "US") or empty.'),
      language: z.string().default('').describe('Language code (e.g. "de-DE", "en-US") or empty.'),
    },
    handler: async ({ q, country, language }, { bing }) => {
      const stats = (await bing.get<KeywordStat[]>('GetKeywordStats', { q, country, language })) ?? [];
      return {
        query: q,
        country,
        language,
        count: Array.isArray(stats) ? stats.length : 0,
        stats,
      };
    },
  });

  registrar.register({
    name: 'get_related_keywords',
    title: 'Get Related Keywords',
    description:
      'Discovers related keyword ideas and search impression volumes from Bing for keyword research.',
    tier: 'readonly',
    inputSchema: {
      q: z.string().min(1).describe('Seed keyword phrase.'),
      country: z.string().default('').describe('Two-letter ISO country code or empty for worldwide.'),
      language: z.string().default('').describe('Language code or empty for all languages.'),
      startDate: isoDateSchema.describe('Start date in YYYY-MM-DD format.'),
      endDate: isoDateSchema.describe('End date in YYYY-MM-DD format.'),
      limit: z.number().int().min(1).max(200).default(50).describe('Max related keywords to return.'),
    },
    handler: async ({ q, country, language, startDate, endDate, limit }, { bing }) => {
      const raw =
        (await bing.get<KeywordStat[]>('GetRelatedKeywords', {
          q,
          country,
          language,
          startDate: formatDateOnly(startDate),
          endDate: formatDateOnly(endDate),
        })) ?? [];
      const sorted = [...raw].sort((a, b) => (b.Impressions ?? 0) - (a.Impressions ?? 0));
      return {
        seedQuery: q,
        country,
        language,
        totalFound: sorted.length,
        returned: Math.min(sorted.length, limit),
        keywords: sorted.slice(0, limit),
      };
    },
  });
}
