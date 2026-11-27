import { z } from 'zod';
import type {
  BlockedUrl,
  CountryRegionSettings,
  DeepLinkBlock,
  QueryParameter,
} from '../client/types.js';
import { assertUrlBelongsToSite } from '../security.js';
import {
  destructiveGuardSchema,
  httpUrlSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

export function registerSeoConfigTools(registrar: ToolRegistrar): void {
  // --- Blocked URLs ---
  registrar.register({
    name: 'get_blocked_urls',
    title: 'Get Blocked URLs',
    description: 'Lists URLs or directories currently blocked from appearing in Bing Search results.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const blocked = (await bing.get<BlockedUrl[]>('GetBlockedUrls', { siteUrl })) ?? [];
      return { siteUrl, count: Array.isArray(blocked) ? blocked.length : 0, blockedUrls: blocked };
    },
  });

  registrar.register({
    name: 'add_blocked_url',
    title: 'Block URL from Bing Search',
    description:
      'DESTRUCTIVE / HIGH-IMPACT: Blocks a page or directory from Bing Search results or cache. Requires full mode and confirm=true.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Page or directory URL on siteUrl to block.'),
      entityType: z
        .number()
        .int()
        .min(0)
        .max(1)
        .default(0)
        .describe('0 = Page, 1 = Directory.'),
      requestType: z
        .number()
        .int()
        .min(0)
        .max(1)
        .default(0)
        .describe('0 = FullRemoval (remove from index & cache), 1 = CacheOnly.'),
      ...destructiveGuardSchema,
    },
    handler: async ({ siteUrl, url, entityType, requestType, confirm, dryRun }, { bing }) => {
      assertUrlBelongsToSite(url, siteUrl);
      if (dryRun) {
        return { dryRun: true, action: 'AddBlockedUrl', siteUrl, url, entityType, requestType };
      }
      if (!confirm) {
        throw new Error(
          `Refused to block URL "${url}" from Bing Search without confirm=true. Pass confirm: true to proceed.`,
        );
      }
      await bing.post('AddBlockedUrl', {
        siteUrl,
        blockedUrl: {
          Url: url,
          EntityType: entityType,
          RequestType: requestType,
        },
      });
      return { status: 'url_blocked', siteUrl, url, entityType, requestType };
    },
  });

  registrar.register({
    name: 'remove_blocked_url',
    title: 'Remove Blocked URL',
    description: 'Removes an existing URL block so Bing can show the page again. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema,
      entityType: z.number().int().min(0).max(1).default(0),
      requestType: z.number().int().min(0).max(1).default(0),
    },
    handler: async ({ siteUrl, url, entityType, requestType }, { bing }) => {
      await bing.post('RemoveBlockedUrl', {
        siteUrl,
        blockedUrl: {
          Url: url,
          EntityType: entityType,
          RequestType: requestType,
        },
      });
      return { status: 'block_removed', siteUrl, url };
    },
  });

  // --- Deep Link Blocks ---
  registrar.register({
    name: 'get_deep_link_blocks',
    title: 'Get Deep Link Blocks',
    description: 'Lists blocked sitelinks / deep links configured for your site.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const blocks = (await bing.get<DeepLinkBlock[]>('GetDeepLinkBlocks', { siteUrl })) ?? [];
      return { siteUrl, count: Array.isArray(blocks) ? blocks.length : 0, deepLinkBlocks: blocks };
    },
  });

  registrar.register({
    name: 'add_deep_link_block',
    title: 'Add Deep Link Block',
    description: 'Blocks a deep link (sitelink) from appearing under your Bing search snippet. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      searchUrl: httpUrlSchema.describe('Search result URL under which the deep link appears.'),
      deepLinkUrl: httpUrlSchema.describe('Deep link URL to suppress.'),
      market: z.string().default('en-US').describe('Market code (e.g. "de-DE", "en-US").'),
    },
    handler: async ({ siteUrl, searchUrl, deepLinkUrl, market }, { bing }) => {
      await bing.post('AddDeepLinkBlock', { siteUrl, searchUrl, deepLinkUrl, market });
      return { status: 'deep_link_blocked', siteUrl, searchUrl, deepLinkUrl, market };
    },
  });

  registrar.register({
    name: 'remove_deep_link_block',
    title: 'Remove Deep Link Block',
    description: 'Removes an existing deep link block. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      searchUrl: httpUrlSchema,
      deepLinkUrl: httpUrlSchema,
      market: z.string().default('en-US'),
    },
    handler: async ({ siteUrl, searchUrl, deepLinkUrl, market }, { bing }) => {
      await bing.post('RemoveDeepLinkBlock', { siteUrl, searchUrl, deepLinkUrl, market });
      return { status: 'deep_link_block_removed', siteUrl, searchUrl, deepLinkUrl, market };
    },
  });

  // --- Query Parameters (URL Normalization) ---
  registrar.register({
    name: 'get_query_parameters',
    title: 'Get URL Query Parameters',
    description: 'Lists URL normalization query parameters configured for Bingbot (e.g. utm_source, sessionid).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const params = (await bing.get<QueryParameter[]>('GetQueryParameters', { siteUrl })) ?? [];
      return { siteUrl, count: Array.isArray(params) ? params.length : 0, queryParameters: params };
    },
  });

  registrar.register({
    name: 'add_query_parameter',
    title: 'Add URL Query Parameter',
    description: 'Adds a query parameter for Bingbot URL normalization. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      queryParameter: z.string().min(1).max(100).describe('Query parameter name (e.g. "utm_source").'),
    },
    handler: async ({ siteUrl, queryParameter }, { bing }) => {
      await bing.post('AddQueryParameter', { siteUrl, queryParameter });
      return { status: 'query_parameter_added', siteUrl, queryParameter };
    },
  });

  registrar.register({
    name: 'remove_query_parameter',
    title: 'Remove URL Query Parameter',
    description: 'Removes a query parameter normalization rule. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      queryParameter: z.string().min(1).max(100),
    },
    handler: async ({ siteUrl, queryParameter }, { bing }) => {
      await bing.post('RemoveQueryParameter', { siteUrl, queryParameter });
      return { status: 'query_parameter_removed', siteUrl, queryParameter };
    },
  });

  registrar.register({
    name: 'enable_disable_query_parameter',
    title: 'Enable or Disable URL Query Parameter',
    description: 'Toggles an existing query parameter normalization rule on or off. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      queryParameter: z.string().min(1).max(100),
      isEnabled: z.boolean().describe('true to enable ignoring the parameter, false to disable.'),
    },
    handler: async ({ siteUrl, queryParameter, isEnabled }, { bing }) => {
      await bing.post('EnableDisableQueryParameter', { siteUrl, queryParameter, isEnabled });
      return { status: 'query_parameter_updated', siteUrl, queryParameter, isEnabled };
    },
  });

  // --- Country / Region Geo-Targeting ---
  registrar.register({
    name: 'get_country_region_settings',
    title: 'Get Country/Region Geo-Targeting',
    description: 'Retrieves geographical targeting rules configured for the site, subdomains, or directories.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const settings =
        (await bing.get<CountryRegionSettings[]>('GetCountryRegionSettings', { siteUrl })) ?? [];
      return {
        siteUrl,
        count: Array.isArray(settings) ? settings.length : 0,
        settings,
      };
    },
  });

  registrar.register({
    name: 'add_country_region_settings',
    title: 'Add Country/Region Geo-Targeting',
    description: 'Sets geographical targeting for a domain, subdomain, directory, or page. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Domain, subdomain, directory, or page URL to geo-target.'),
      twoLetterIsoCountryName: z
        .string()
        .length(2)
        .transform((s) => s.toUpperCase())
        .describe('Two-letter ISO 3166-1 country code (e.g. "DE", "AT", "CH", "US").'),
      type: z
        .number()
        .int()
        .min(0)
        .max(3)
        .default(0)
        .describe('0=Domain, 1=Subdomain, 2=Directory, 3=Page.'),
    },
    handler: async ({ siteUrl, url, twoLetterIsoCountryName, type }, { bing }) => {
      assertUrlBelongsToSite(url, siteUrl);
      await bing.post('AddCountryRegionSettings', {
        siteUrl,
        settings: {
          Type: type,
          Url: url,
          TwoLetterIsoCountryName: twoLetterIsoCountryName,
        },
      });
      return { status: 'geo_targeting_added', siteUrl, url, twoLetterIsoCountryName, type };
    },
  });

  registrar.register({
    name: 'remove_country_region_settings',
    title: 'Remove Country/Region Geo-Targeting',
    description: 'Removes a geographical targeting rule. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema,
      twoLetterIsoCountryName: z
        .string()
        .length(2)
        .transform((s) => s.toUpperCase()),
      type: z.number().int().min(0).max(3).default(0),
    },
    handler: async ({ siteUrl, url, twoLetterIsoCountryName, type }, { bing }) => {
      await bing.post('RemoveCountryRegionSettings', {
        siteUrl,
        settings: {
          Type: type,
          Url: url,
          TwoLetterIsoCountryName: twoLetterIsoCountryName,
        },
      });
      return { status: 'geo_targeting_removed', siteUrl, url, twoLetterIsoCountryName, type };
    },
  });
}
