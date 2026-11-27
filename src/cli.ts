import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BingWebmasterClient } from './client/bing-client.js';
import type { BingSite } from './client/types.js';
import { loadConfig } from './config.js';
import { SafeLogger } from './security.js';
import { SERVER_NAME, SERVER_VERSION } from './server.js';

export function formatHelpText(): string {
  return `${SERVER_NAME} v${SERVER_VERSION}
Security-first, ToS-compliant MCP server for the official Bing Webmaster Tools JSON API & IndexNow.

Usage:
  ${SERVER_NAME} [options]

Options:
  --help, -h                 Show this help message
  --version, -v              Print server version
  --init                     Print ready-to-paste MCP client config snippets (Claude, Cursor, VS Code)
  --doctor                   Run a live pre-flight connectivity and configuration check
  --transport <stdio|http>   Transport mode (default: stdio)
  --host <address>           Bind address for HTTP mode (default: 127.0.0.1)
  --port <number>            Port for HTTP mode (default: 3000)

Environment Variables:
  BING_WEBMASTER_API_KEY     (required) API key from Bing Webmaster Tools -> Settings -> API Access
  BING_MCP_MODE              Safety mode: readonly (default) | submit | full
  BING_TIMEOUT_MS            Request timeout in ms (default: 30000, range: 1000-120000)
  BING_MAX_CONCURRENCY       Max parallel Bing API calls (default: 2, range: 1-5)
  BING_DEDUPE_TTL_SECONDS    Ephemeral in-memory GET deduplication TTL (default: 0 = off, max: 300)
  INDEXNOW_API_KEY           (optional) Enables indexnow_submit_urls in submit/full mode
  INDEXNOW_KEY_LOCATION      (optional) Custom URL if IndexNow key file is not at domain root
  MCP_HTTP_AUTH_TOKEN        (optional) Bearer token required for POST /mcp in HTTP mode
  MCP_HTTP_ALLOWED_ORIGINS   (optional) Comma-separated allowed Origin headers in HTTP mode
`;
}

export function formatInitSnippets(entryPath?: string): string {
  const resolvedEntry =
    entryPath ?? resolve(fileURLToPath(import.meta.url), '..', 'index.js');

  const baseConfig = {
    mcpServers: {
      'bing-webmaster': {
        command: 'node',
        args: [resolvedEntry],
        env: {
          BING_WEBMASTER_API_KEY: 'YOUR_BING_WEBMASTER_API_KEY',
          BING_MCP_MODE: 'readonly',
        },
      },
    },
  };

  const submitWithIndexNow = {
    mcpServers: {
      'bing-webmaster': {
        command: 'node',
        args: [resolvedEntry],
        env: {
          BING_WEBMASTER_API_KEY: 'YOUR_BING_WEBMASTER_API_KEY',
          BING_MCP_MODE: 'submit',
          INDEXNOW_API_KEY: 'YOUR_32_CHAR_INDEXNOW_KEY',
        },
      },
    },
  };

  return [
    `=== ${SERVER_NAME} Setup Snippets ===`,
    '',
    '1) Safe Read-Only Config (Claude Desktop / Cursor / T3 Code):',
    JSON.stringify(baseConfig, null, 2),
    '',
    '2) Indexing & IndexNow Config (BING_MCP_MODE=submit):',
    JSON.stringify(submitWithIndexNow, null, 2),
    '',
    '3) Claude Code CLI:',
    `claude mcp add bing-webmaster -e BING_WEBMASTER_API_KEY=YOUR_KEY -e BING_MCP_MODE=readonly -- node "${resolvedEntry}"`,
    '',
    '4) Verify setup:',
    `BING_WEBMASTER_API_KEY=YOUR_KEY node "${resolvedEntry}" --doctor`,
    '',
  ].join('\n');
}

export async function runDoctor(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION} — Diagnostics\n\n`);

  let config;
  try {
    config = loadConfig(env, []);
    process.stdout.write(`[OK]   Configuration valid (mode=${config.safetyMode}, transport=${config.transport})\n`);
  } catch (err) {
    process.stdout.write(`[FAIL] ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  if (config.indexNowApiKey) {
    process.stdout.write(
      `[OK]   IndexNow key configured${config.indexNowKeyLocation ? ` (custom keyLocation set)` : ' (domain root key file expected)'}\n`,
    );
    if (config.safetyMode === 'readonly') {
      process.stdout.write(
        `[WARN] INDEXNOW_API_KEY is set, but BING_MCP_MODE=readonly locks submit tools. Set BING_MCP_MODE=submit to use indexnow_submit_urls.\n`,
      );
    }
  } else {
    process.stdout.write(
      `[INFO] IndexNow not configured (optional). Set INDEXNOW_API_KEY & BING_MCP_MODE=submit to enable instant indexing.\n`,
    );
  }

  const logger = new SafeLogger([config.bingApiKey, config.indexNowApiKey]);
  const client = new BingWebmasterClient(config, { logger });

  try {
    const sites = (await client.get<BingSite[]>('GetUserSites')) ?? [];
    const verified = sites.filter((s) => s.IsVerified);
    process.stdout.write(
      `[OK]   Bing Webmaster JSON API reachable (${sites.length} site(s), ${verified.length} verified)\n`,
    );
    for (const s of sites) {
      process.stdout.write(`       - ${s.Url} [${s.IsVerified ? 'verified' : 'unverified'}]\n`);
    }
    return 0;
  } catch (err) {
    process.stdout.write(
      `[FAIL] Bing API check failed: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
}

export async function handleCliUtilityFlags(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number | null> {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(formatHelpText());
    return 0;
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION}\n`);
    return 0;
  }
  if (argv.includes('--init')) {
    process.stdout.write(formatInitSnippets());
    return 0;
  }
  if (argv.includes('--doctor')) {
    return runDoctor(env);
  }
  return null;
}
