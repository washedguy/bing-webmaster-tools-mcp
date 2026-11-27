import type { FeedInfo } from '../client/types.js';
import { assertUrlBelongsToSite } from '../security.js';
import {
  destructiveGuardSchema,
  httpUrlSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

export function registerFeedTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_feeds',
    title: 'Get Sitemaps & Feeds',
    description:
      'Lists all sitemaps, RSS, and Atom feeds submitted for a verified site, including crawl status and URL counts.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const feeds = (await bing.get<FeedInfo[]>('GetFeeds', { siteUrl })) ?? [];
      return {
        siteUrl,
        count: Array.isArray(feeds) ? feeds.length : 0,
        feeds,
      };
    },
  });

  registrar.register({
    name: 'submit_feed',
    title: 'Submit Sitemap or Feed',
    description:
      'Submits an XML sitemap, RSS, or Atom feed URL belonging to your verified site. Requires submit or full mode.',
    tier: 'submit',
    inputSchema: {
      siteUrl: siteUrlSchema,
      feedUrl: httpUrlSchema.describe('Full URL of the sitemap or feed (e.g. "https://example.com/sitemap.xml").'),
    },
    handler: async ({ siteUrl, feedUrl }, { bing }) => {
      assertUrlBelongsToSite(feedUrl, siteUrl);
      await bing.post('SubmitFeed', { siteUrl, feedUrl });
      return { status: 'feed_submitted', siteUrl, feedUrl };
    },
  });

  registrar.register({
    name: 'remove_feed',
    title: 'Remove Sitemap or Feed',
    description:
      'DESTRUCTIVE: Removes a previously submitted sitemap/feed from Bing Webmaster Tools. Requires full mode and confirm=true.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      siteUrl: siteUrlSchema,
      feedUrl: httpUrlSchema.describe('Full URL of the sitemap/feed to remove.'),
      ...destructiveGuardSchema,
    },
    handler: async ({ siteUrl, feedUrl, confirm, dryRun }, { bing }) => {
      if (dryRun) {
        return { dryRun: true, action: 'RemoveFeed', siteUrl, feedUrl };
      }
      if (!confirm) {
        throw new Error(
          `Refused to remove feed "${feedUrl}" without confirm=true. Pass confirm: true to proceed.`,
        );
      }
      await bing.post('RemoveFeed', { siteUrl, feedUrl });
      return { status: 'feed_removed', siteUrl, feedUrl };
    },
  });
}
