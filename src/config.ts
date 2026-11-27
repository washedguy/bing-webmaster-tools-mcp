import { z } from 'zod';

export type SafetyMode = 'readonly' | 'submit' | 'full';
export type SafetyTier = 'readonly' | 'submit' | 'full';
export type TransportMode = 'stdio' | 'http';

export interface AppConfig {
  bingApiKey: string;
  safetyMode: SafetyMode;
  timeoutMs: number;
  maxConcurrency: number;
  dedupeTtlSeconds: number;
  indexNowApiKey?: string;
  indexNowKeyLocation?: string;
  transport: TransportMode;
  httpHost: string;
  httpPort: number;
  httpAuthToken?: string;
  httpAllowedOrigins: string[];
}

const SafetyModeSchema = z.enum(['readonly', 'submit', 'full']);
const TransportModeSchema = z.enum(['stdio', 'http']);

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${name}="${raw}": expected integer between ${min} and ${max}`);
  }
  return parsed;
}

export function parseCliArgs(argv: string[]): {
  transport?: TransportMode;
  host?: string;
  port?: number;
} {
  const result: { transport?: TransportMode; host?: string; port?: number } = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--transport' && argv[i + 1]) {
      result.transport = TransportModeSchema.parse(argv[i + 1]);
      i += 1;
    } else if (arg?.startsWith('--transport=')) {
      result.transport = TransportModeSchema.parse(arg.slice('--transport='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      result.host = argv[i + 1];
      i += 1;
    } else if (arg?.startsWith('--host=')) {
      result.host = arg.slice('--host='.length);
    } else if (arg === '--port' && argv[i + 1]) {
      result.port = parsePositiveInt(argv[i + 1], 3000, 1, 65535, '--port');
      i += 1;
    } else if (arg?.startsWith('--port=')) {
      result.port = parsePositiveInt(arg.slice('--port='.length), 3000, 1, 65535, '--port');
    }
  }
  return result;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv.slice(2),
): AppConfig {
  const cli = parseCliArgs(argv);

  const bingApiKey = env.BING_WEBMASTER_API_KEY?.trim() ?? '';
  if (!bingApiKey) {
    throw new Error(
      'Missing required environment variable BING_WEBMASTER_API_KEY. Generate an API key in Bing Webmaster Tools -> Settings -> API Access.',
    );
  }

  const rawMode = (env.BING_MCP_MODE?.trim().toLowerCase() || 'readonly') as string;
  const safetyMode = SafetyModeSchema.parse(rawMode);

  const rawTransport = cli.transport ?? (env.MCP_TRANSPORT?.trim().toLowerCase() || 'stdio');
  const transport = TransportModeSchema.parse(rawTransport);

  const httpHost = cli.host ?? (env.MCP_HTTP_HOST?.trim() || '127.0.0.1');
  const httpPort = cli.port ?? parsePositiveInt(env.MCP_HTTP_PORT, 3000, 1, 65535, 'MCP_HTTP_PORT');

  const httpAllowedOrigins = (env.MCP_HTTP_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const indexNowApiKey = env.INDEXNOW_API_KEY?.trim() || undefined;
  const indexNowKeyLocation = env.INDEXNOW_KEY_LOCATION?.trim() || undefined;
  const httpAuthToken = env.MCP_HTTP_AUTH_TOKEN?.trim() || undefined;

  return {
    bingApiKey,
    safetyMode,
    timeoutMs: parsePositiveInt(env.BING_TIMEOUT_MS, 30000, 1000, 120000, 'BING_TIMEOUT_MS'),
    maxConcurrency: parsePositiveInt(env.BING_MAX_CONCURRENCY, 2, 1, 5, 'BING_MAX_CONCURRENCY'),
    dedupeTtlSeconds: parsePositiveInt(
      env.BING_DEDUPE_TTL_SECONDS,
      0,
      0,
      300,
      'BING_DEDUPE_TTL_SECONDS',
    ),
    indexNowApiKey,
    indexNowKeyLocation,
    transport,
    httpHost,
    httpPort,
    httpAuthToken,
    httpAllowedOrigins,
  };
}

export function getPublicConfigSummary(config: AppConfig): Record<string, unknown> {
  return {
    safetyMode: config.safetyMode,
    transport: config.transport,
    timeoutMs: config.timeoutMs,
    maxConcurrency: config.maxConcurrency,
    ephemeralDedupeTtlSeconds: config.dedupeTtlSeconds,
    indexNowEnabled: Boolean(config.indexNowApiKey),
    bingApiKeyConfigured: Boolean(config.bingApiKey),
    httpAuthEnabled: Boolean(config.httpAuthToken),
    tosCompliance: {
      officialJsonApiOnly: true,
      noScraping: true,
      noPersistentDiskCache: true,
      hostPinnedTo: [
        'https://ssl.bing.com/webmaster/api.svc/json/',
        ...(config.indexNowApiKey ? ['https://api.indexnow.org/indexnow'] : []),
      ],
    },
  };
}
