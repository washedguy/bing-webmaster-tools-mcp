import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BingSite } from '../client/types.js';
import { getPublicConfigSummary } from '../config.js';
import type { ToolContext, ToolRegistrar } from '../tools/registry.js';

export function registerResources(
  server: McpServer,
  ctx: ToolContext,
  registrar: ToolRegistrar,
): void {
  server.registerResource(
    'bing_sites',
    'bing://sites',
    {
      title: 'Verified Bing Webmaster Sites',
      description: 'Live list of websites registered in your Bing Webmaster Tools account.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const sites = (await ctx.bing.get<BingSite[]>('GetUserSites')) ?? [];
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ count: sites.length, sites }, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'bing_config',
    'bing://config',
    {
      title: 'Bing MCP Server Configuration & Active Tools',
      description:
        'Public runtime configuration, active safety mode, ToS compliance flags, and list of enabled/skipped tools (never exposes API keys).',
      mimeType: 'application/json',
    },
    async (uri) => {
      const payload = {
        ...getPublicConfigSummary(ctx.config),
        tools: registrar.getSummary(),
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );
}
