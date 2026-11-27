import { z } from 'zod';
import type { UrlInfo, UrlTrafficInfo } from '../client/types.js';
import { httpUrlSchema, siteUrlSchema, type ToolRegistrar } from './registry.js';

export function registerInspectionTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_url_info',
    title: 'Inspect URL Index Info',
    description:
      'Retrieves Bing index details for a specific URL: HTTP status, last crawled date, discovery date, document size, anchor count, and child URL count.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Specific URL or directory path to inspect.'),
    },
    handler: async ({ siteUrl, url }, { bing }) => {
      const info = await bing.get<UrlInfo>('GetUrlInfo', { siteUrl, url });
      return { siteUrl, url, info };
    },
  });

  registrar.register({
    name: 'get_url_traffic_info',
    title: 'Get URL Traffic Info',
    description: 'Retrieves Bing clicks and impressions recorded for a specific URL or directory path.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Specific URL or directory path.'),
    },
    handler: async ({ siteUrl, url }, { bing }) => {
      const traffic = await bing.get<UrlTrafficInfo>('GetUrlTrafficInfo', { siteUrl, url });
      return { siteUrl, url, traffic };
    },
  });

  registrar.register({
    name: 'get_children_url_info',
    title: 'Get Children URL Index Info',
    description:
      'Drills down into index info for child URLs under a directory/path (supports pagination and optional filter parameters).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Parent directory or site URL to inspect children for.'),
      page: z.number().int().min(0).default(0).describe('Zero-based page index.'),
      filterProperties: z
        .object({
          CrawlDateFilter: z.number().int().optional(),
          DiscoveredDateFilter: z.number().int().optional(),
          DocFlagsFilters: z.number().int().optional(),
          HttpCodeFilters: z.number().int().optional(),
        })
        .optional()
        .describe('Optional Bing FilterProperties object.'),
    },
    handler: async ({ siteUrl, url, page, filterProperties }, { bing }) => {
      const children = await bing.post<UrlInfo[]>('GetChildrenUrlInfo', {
        siteUrl,
        url,
        page,
        filterProperties: filterProperties ?? {},
      });
      return {
        siteUrl,
        parentUrl: url,
        page,
        count: Array.isArray(children) ? children.length : 0,
        children: children ?? [],
      };
    },
  });

  registrar.register({
    name: 'get_children_url_traffic_info',
    title: 'Get Children URL Traffic Info',
    description: 'Retrieves clicks and impressions for child URLs under a parent directory/path.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Parent directory or site URL.'),
      page: z.number().int().min(0).default(0).describe('Zero-based page index.'),
      limit: z.number().int().min(1).max(200).default(50),
    },
    handler: async ({ siteUrl, url, page, limit }, { bing }) => {
      const raw =
        (await bing.get<UrlTrafficInfo[]>('GetChildrenUrlTrafficInfo', { siteUrl, url, page })) ?? [];
      const sorted = [...raw].sort((a, b) => (b.Clicks ?? 0) - (a.Clicks ?? 0));
      return {
        siteUrl,
        parentUrl: url,
        page,
        totalReturnedByBing: sorted.length,
        children: sorted.slice(0, limit),
      };
    },
  });
}
