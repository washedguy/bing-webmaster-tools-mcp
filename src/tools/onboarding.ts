import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getPublicConfigSummary } from '../config.js';
import type { ToolRegistrar } from './registry.js';

export type SetupGuideTopic =
  | 'quickstart'
  | 'indexnow'
  | 'safety_modes'
  | 'http_transport'
  | 'ai_performance_csv';

export function buildSetupGuide(topic: SetupGuideTopic): Record<string, unknown> {
  switch (topic) {
    case 'indexnow':
      return {
        topic: 'indexnow',
        title: 'IndexNow Setup & Usage Guide',
        summary:
          'IndexNow notifies Bing (and other participating search engines like Yandex, Seznam, Naver) immediately when URLs are created, updated, or deleted — without Bing Webmaster Tools daily URL submission quotas.',
        steps: [
          {
            step: 1,
            title: 'Generate a dedicated IndexNow key (8-128 hex/alphanumeric characters)',
            detail:
              'This is separate from your Bing Webmaster API key. Call the `generate_indexnow_key` tool or run `openssl rand -hex 16`.',
          },
          {
            step: 2,
            title: 'Host the verification text file at your domain root',
            detail:
              'Create a UTF-8 text file at `https://<your-domain>/<YOUR_KEY>.txt` whose entire content is `<YOUR_KEY>` (no HTML, no extra whitespace). Verify it returns HTTP 200.',
          },
          {
            step: 3,
            title: 'Configure MCP environment variables',
            detail:
              'Set `BING_MCP_MODE=submit` (or `full`) and `INDEXNOW_API_KEY=<YOUR_KEY>`. Only set `INDEXNOW_KEY_LOCATION` if the `.txt` file is hosted in a subdirectory instead of the domain root.',
          },
          {
            step: 4,
            title: 'Submit URLs via `indexnow_submit_urls`',
            detail:
              'Supports up to 10,000 URLs per call, automatic deduplication, host validation, and `dryRun: true`. HTTP 200 = accepted immediately, HTTP 202 = accepted (key verification in progress), HTTP 403 = key file unreachable or content mismatch.',
          },
        ],
        whenToUseWhat: {
          indexnow_submit_urls: 'Best for routine new, updated, or deleted URLs (high volume, multi-engine).',
          submit_url_or_batch: 'Direct Bing Webmaster URL submission (subject to site-specific daily/monthly quota).',
          submit_content: 'Push raw HTTP response/HTML + structured data directly without waiting for Bingbot crawl.',
          fetch_url: 'On-demand Bingbot fetch diagnostic for a single URL.',
        },
      };

    case 'safety_modes':
      return {
        topic: 'safety_modes',
        title: 'Safety Modes & Destructive Action Guards',
        modes: {
          readonly: 'Default. Enables all read, analytics, inspection, diagnostics, and composite audit tools. Zero write risk.',
          submit: 'Adds non-destructive indexing tools: submit_url, submit_url_batch, submit_content, submit_feed, fetch_url, indexnow_submit_urls.',
          full: 'Enables all administrative & destructive tools (delete_site, add_blocked_url, submit_site_move, remove_feed, crawl settings, roles). High-impact destructive tools still require `confirm: true` and support `dryRun: true`.',
        },
        howToSwitch: 'Set `BING_MCP_MODE=readonly|submit|full` in your MCP client environment configuration and restart the MCP server.',
      };

    case 'http_transport':
      return {
        topic: 'http_transport',
        title: 'Streamable HTTP Transport Setup',
        command:
          'BING_WEBMASTER_API_KEY=... BING_MCP_MODE=readonly MCP_HTTP_AUTH_TOKEN=... node dist/index.js --transport http --host 127.0.0.1 --port 3000',
        endpoints: {
          mcp: 'POST /mcp (stateless Streamable HTTP)',
          health: 'GET /health (public health status without secrets)',
        },
        securityNotes: [
          'Binds to 127.0.0.1 by default.',
          'Always set MCP_HTTP_AUTH_TOKEN when exposing beyond localhost.',
          'Configure MCP_HTTP_ALLOWED_ORIGINS (comma-separated) for browser clients to protect against DNS rebinding.',
        ],
      };

    case 'ai_performance_csv':
      return {
        topic: 'ai_performance_csv',
        title: 'AI Performance Report (Local CSV Analysis)',
        summary:
          'Microsoft does not yet provide a public API for the Bing Webmaster Tools AI Performance dashboard (Copilot citations, grounding queries, citation share). To stay 100% ToS-compliant without scraping, export the CSV manually from the Bing dashboard and pass it to `analyze_ai_performance_csv`.',
        steps: [
          'Open Bing Webmaster Tools -> AI Performance.',
          'Export the report table as a `.csv` file.',
          'Call `analyze_ai_performance_csv` with either `filePath` (absolute path to the `.csv`) or `csvContent`.',
        ],
      };

    case 'quickstart':
    default:
      return {
        topic: 'quickstart',
        title: 'Bing Webmaster Tools MCP Quickstart',
        steps: [
          'Generate your API key in Bing Webmaster Tools -> Settings -> API Access.',
          'Set `BING_WEBMASTER_API_KEY` in your MCP client config (default mode is `readonly`).',
          'Run `bing-webmaster-tools-mcp --doctor` in your terminal to verify connectivity and list verified sites.',
          'Start with `get_user_sites`, `seo_site_health_audit`, or `seo_find_opportunities`.',
          'To enable URL submissions or IndexNow, set `BING_MCP_MODE=submit` (and optionally `INDEXNOW_API_KEY`).',
        ],
        cliHelpers: {
          '--help': 'Show CLI flags and environment variables',
          '--doctor': 'Run a live pre-flight connectivity and configuration check',
          '--init': 'Print ready-to-paste config snippets for Claude Desktop, Claude Code, Cursor, and VS Code',
        },
      };
  }
}

export function registerOnboardingTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_server_status',
    title: 'Get MCP Server Status & Active Capabilities',
    description:
      'Reports the active safety mode (readonly/submit/full), whether IndexNow is configured, ToS compliance guarantees, and which tools are enabled or locked by the current mode. Never exposes API keys.',
    tier: 'readonly',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {},
    handler: async (_args, { config }) => {
      const summary = registrar.getSummary();
      const hints: string[] = [];
      if (config.safetyMode === 'readonly') {
        hints.push(
          'Server is in `readonly` mode. Set `BING_MCP_MODE=submit` to unlock URL/Content/Sitemap/IndexNow submission, or `full` for admin tools.',
        );
      }
      if (!config.indexNowApiKey) {
        hints.push(
          'IndexNow is not configured yet. Call `get_setup_guide` with topic="indexnow" or `generate_indexnow_key` to set it up.',
        );
      }
      return {
        ...getPublicConfigSummary(config),
        tools: summary,
        hints,
      };
    },
  });

  registrar.register({
    name: 'get_setup_guide',
    title: 'Get Setup & Usage Guide',
    description:
      'Returns step-by-step setup and usage instructions for Quickstart, IndexNow, Safety Modes, Streamable HTTP transport, or AI Performance CSV analysis.',
    tier: 'readonly',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      topic: z
        .enum(['quickstart', 'indexnow', 'safety_modes', 'http_transport', 'ai_performance_csv'])
        .default('quickstart')
        .describe('Topic to retrieve setup instructions for.'),
    },
    handler: async ({ topic }) => buildSetupGuide(topic),
  });

  registrar.register({
    name: 'generate_indexnow_key',
    title: 'Generate IndexNow Verification Key',
    description:
      'Locally generates a cryptographically secure 32-character IndexNow key and returns exact file-hosting and MCP configuration instructions. Performs zero network requests.',
    tier: 'readonly',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      domain: z
        .string()
        .optional()
        .describe('Optional domain name (e.g. "example.com") to personalize the verification URL example.'),
    },
    handler: async ({ domain }) => {
      const key = randomBytes(16).toString('hex');
      const cleanDomain = (domain ?? 'example.com')
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '');

      return {
        key,
        fileName: `${key}.txt`,
        fileContent: key,
        verificationUrl: `https://${cleanDomain}/${key}.txt`,
        mcpEnvSnippet: {
          BING_MCP_MODE: 'submit',
          INDEXNOW_API_KEY: key,
        },
        nextSteps: [
          `1. Save a UTF-8 file named "${key}.txt" in your website's public root containing ONLY "${key}".`,
          `2. Deploy and confirm https://${cleanDomain}/${key}.txt returns HTTP 200 with body "${key}".`,
          '3. Add BING_MCP_MODE="submit" and INDEXNOW_API_KEY to your MCP server config and restart the client.',
          '4. Call `indexnow_submit_urls` (start with `dryRun: true` if desired).',
        ],
      };
    },
  });
}
