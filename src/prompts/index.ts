import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'bing_seo_audit',
    {
      title: 'Bing SEO Health & Quick-Win Audit',
      description:
        'Runs a structured technical SEO, crawl health, and quick-win keyword audit for a verified Bing site.',
      argsSchema: {
        siteUrl: z.string().describe('Verified site URL (e.g. "https://example.com/")'),
        days: z.string().optional().describe('Lookback window in days (default "28")'),
      },
    },
    ({ siteUrl, days }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Perform a complete Bing Webmaster Tools SEO audit for ${siteUrl} (lookback: ${days ?? '28'} days):`,
              '1. Call `seo_site_health_audit` to assess traffic trend, crawl errors, sitemaps, blocked URLs, and submission quota.',
              '2. Call `seo_find_opportunities` to find striking-distance keywords (pos 4-15) and low-CTR top-5 pages.',
              '3. Summarize findings in a prioritized action plan (Critical Technical Fixes -> Quick Wins -> Growth Opportunities).',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'bing_traffic_drop_investigation',
    {
      title: 'Bing Traffic Drop Root-Cause Investigation',
      description:
        'Compares two date periods and correlates traffic drops with crawl errors, indexing issues, or blocked URLs.',
      argsSchema: {
        siteUrl: z.string().describe('Verified site URL'),
        currentStart: z.string().describe('Drop period start (YYYY-MM-DD)'),
        currentEnd: z.string().describe('Drop period end (YYYY-MM-DD)'),
        previousStart: z.string().describe('Baseline period start (YYYY-MM-DD)'),
        previousEnd: z.string().describe('Baseline period end (YYYY-MM-DD)'),
      },
    },
    ({ siteUrl, currentStart, currentEnd, previousStart, previousEnd }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Investigate a Bing traffic drop on ${siteUrl} comparing ${currentStart}..${currentEnd} vs. ${previousStart}..${previousEnd}:`,
              '1. Run `seo_compare_periods` for both `dimension: "queries"` and `dimension: "pages"`.',
              '2. Check `get_crawl_stats`, `get_crawl_issues`, and `get_blocked_urls` for technical causes.',
              '3. For the top 3 losing URLs, run `seo_inspect_url_full`.',
              '4. Report the root cause(s) and concrete recovery steps.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'bing_indexing_check',
    {
      title: 'Why Is My URL Not Indexed in Bing?',
      description:
        'Diagnoses indexing, crawling, robots/blocking, and backlink signals for a specific URL.',
      argsSchema: {
        siteUrl: z.string().describe('Verified site URL'),
        url: z.string().describe('Specific page URL to diagnose'),
      },
    },
    ({ siteUrl, url }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Diagnose why ${url} (on ${siteUrl}) might not be indexed or ranking in Bing:`,
              '1. Call `seo_inspect_url_full` to check HTTP status, last crawl date, crawl issues, blocked status, traffic, and backlinks.',
              '2. Check `get_feeds` to verify sitemaps are healthy.',
              '3. Explain the likely root cause and, if appropriate and write mode is enabled, suggest submitting via `submit_url` or `indexnow_submit_urls`.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'bing_indexnow_setup',
    {
      title: 'Set Up & Use IndexNow',
      description:
        'Guides the user through checking IndexNow status, generating a key, hosting the verification file, and submitting URLs.',
      argsSchema: {
        domain: z.string().optional().describe('Target domain (e.g. "example.com")'),
      },
    },
    ({ domain }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Help me set up and use IndexNow${domain ? ` for ${domain}` : ''}:`,
              '1. Call `get_server_status` to check whether `BING_MCP_MODE` allows submissions and whether `INDEXNOW_API_KEY` is configured.',
              '2. Call `get_setup_guide` with `topic: "indexnow"`.',
              '3. If I do not have a key yet, offer to generate one via `generate_indexnow_key` and show the exact `.txt` file and MCP config snippet.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
