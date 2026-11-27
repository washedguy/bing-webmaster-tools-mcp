import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BingWebmasterClient } from './client/bing-client.js';
import { IndexNowClient } from './client/indexnow-client.js';
import type { AppConfig } from './config.js';
import { registerPrompts } from './prompts/index.js';
import { registerResources } from './resources/index.js';
import { SafeLogger } from './security.js';
import { registerAnalyticsTools } from './tools/analytics.js';
import { registerCrawlingTools } from './tools/crawling.js';
import { registerFeedTools } from './tools/feeds.js';
import { registerInspectionTools } from './tools/inspection.js';
import { registerKeywordTools } from './tools/keywords.js';
import { registerLinkTools } from './tools/links.js';
import { registerOnboardingTools } from './tools/onboarding.js';
import { ToolRegistrar, type ToolContext } from './tools/registry.js';
import { registerSeoConfigTools } from './tools/seo-config.js';
import { registerSiteTools } from './tools/sites.js';
import { registerSubmissionTools } from './tools/submission.js';
import { registerWorkflowTools } from './tools/workflows.js';

export const SERVER_NAME = 'bing-webmaster-tools-mcp';
export const SERVER_VERSION = '1.0.0';

export interface ServerDependencies {
  bing?: BingWebmasterClient;
  indexNow?: IndexNowClient;
  logger?: SafeLogger;
}

export interface CreatedServer {
  server: McpServer;
  registrar: ToolRegistrar;
  context: ToolContext;
}

export function createBingMcpServer(
  config: AppConfig,
  deps: ServerDependencies = {},
): CreatedServer {
  const logger = deps.logger ?? new SafeLogger([config.bingApiKey, config.indexNowApiKey]);
  const bing = deps.bing ?? new BingWebmasterClient(config, { logger });
  const indexNow = deps.indexNow ?? new IndexNowClient(config);

  const instructions = [
    `Bing Webmaster Tools MCP Server (safety mode: ${config.safetyMode}, IndexNow: ${config.indexNowApiKey ? 'configured' : 'not configured'}).`,
    'Guidance:',
    '- Prefer composite tools (`seo_site_health_audit`, `seo_find_opportunities`, `seo_compare_periods`, `seo_inspect_url_full`) for broad SEO questions before making many individual calls.',
    '- Respect Bing API rate limits: avoid calling per-URL tools like `get_url_info` in large loops; use `get_crawl_stats`, `get_crawl_issues`, or `get_page_stats` instead.',
    '- If the user asks how to set up IndexNow, switch safety modes, or configure the server, call `get_setup_guide`, `get_server_status`, or `generate_indexnow_key`.',
    config.safetyMode === 'readonly'
      ? '- Currently in `readonly` mode: write/submission tools are disabled. Tell the user to set `BING_MCP_MODE=submit` (for URL/Content/IndexNow submission) or `full` (for admin tools).'
      : '- Destructive admin tools require `confirm: true` and support `dryRun: true`. Always preview or confirm with the user before destructive changes.',
  ].join('\n');

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    { instructions },
  );

  const context: ToolContext = { config, bing, indexNow };
  const registrar = new ToolRegistrar(server, context);

  // Register onboarding & diagnostics helpers + all 9 official Bing Webmaster API modules + Composite SEO workflows
  registerOnboardingTools(registrar);
  registerSiteTools(registrar);
  registerAnalyticsTools(registrar);
  registerKeywordTools(registrar);
  registerSubmissionTools(registrar);
  registerFeedTools(registrar);
  registerCrawlingTools(registrar);
  registerInspectionTools(registrar);
  registerLinkTools(registrar);
  registerSeoConfigTools(registrar);
  registerWorkflowTools(registrar);

  // Register MCP Resources & Prompts
  registerResources(server, context, registrar);
  registerPrompts(server);

  return { server, registrar, context };
}
