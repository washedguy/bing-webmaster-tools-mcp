import { z } from 'zod';
import type { LinkCountsResult, LinkDetailsResult } from '../client/types.js';
import { httpUrlSchema, siteUrlSchema, type ToolRegistrar } from './registry.js';

export function registerLinkTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_link_counts',
    title: 'Get Inbound Link Counts',
    description:
      'Lists pages on your site with inbound external backlinks along with link counts (paginated).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      page: z.number().int().min(0).default(0).describe('Zero-based page index.'),
    },
    handler: async ({ siteUrl, page }, { bing }) => {
      const result = await bing.get<LinkCountsResult>('GetLinkCounts', { siteUrl, page });
      return { siteUrl, page, result };
    },
  });

  registrar.register({
    name: 'get_url_links',
    title: 'Get Backlinks for Specific URL',
    description:
      'Retrieves external linking pages and anchor texts pointing to a specific target URL on your site (paginated).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      link: httpUrlSchema.describe('Target URL on your site to inspect inbound links for.'),
      page: z.number().int().min(0).default(0).describe('Zero-based page index.'),
    },
    handler: async ({ siteUrl, link, page }, { bing }) => {
      const result = await bing.get<LinkDetailsResult>('GetUrlLinks', { siteUrl, link, page });
      return { siteUrl, targetUrl: link, page, result };
    },
  });
}
