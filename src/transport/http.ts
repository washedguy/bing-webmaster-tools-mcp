import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { AppConfig } from '../config.js';
import { SafeLogger } from '../security.js';
import { createBingMcpServer, SERVER_NAME, SERVER_VERSION } from '../server.js';

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function checkBearerAuth(req: IncomingMessage, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice('Bearer '.length).trim(), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function checkOrigin(req: IncomingMessage, allowedOrigins: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients (CLI/server-to-server) omit Origin
  if (allowedOrigins.length === 0) {
    // Default DNS-rebinding protection: only allow loopback origins if none configured
    try {
      const parsed = new URL(origin);
      return isLoopbackHost(parsed.hostname);
    } catch {
      return false;
    }
  }
  return allowedOrigins.includes(origin);
}

export async function startStreamableHttpServer(
  config: AppConfig,
  logger: SafeLogger,
): Promise<Server> {
  if (!isLoopbackHost(config.httpHost) && !config.httpAuthToken) {
    logger.warn(
      `Binding Streamable HTTP server to non-loopback host "${config.httpHost}" without MCP_HTTP_AUTH_TOKEN. Set MCP_HTTP_AUTH_TOKEN to protect remote access.`,
    );
  }

  const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url ?? '/').split('?')[0];

    if (pathname === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          server: SERVER_NAME,
          version: SERVER_VERSION,
          safetyMode: config.safetyMode,
          transport: 'streamable-http',
        }),
      );
      return;
    }

    if (pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found. Use POST /mcp or GET /health.' }));
      return;
    }

    if (!checkOrigin(req, config.httpAllowedOrigins)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden origin.' }));
      return;
    }

    if (!checkBearerAuth(req, config.httpAuthToken)) {
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer',
      });
      res.end(JSON.stringify({ error: 'Unauthorized.' }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST' });
      res.end(JSON.stringify({ error: 'Method not allowed. Stateless Streamable HTTP accepts POST /mcp.' }));
      return;
    }

    try {
      const { server } = createBingMcpServer(config, { logger });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on('close', () => {
        void transport.close();
        void server.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      logger.error('Streamable HTTP request failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error.' }));
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.httpPort, config.httpHost, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  logger.info(
    `Bing Webmaster Tools MCP (Streamable HTTP) listening at http://${config.httpHost}:${config.httpPort}/mcp (mode=${config.safetyMode})`,
  );

  return httpServer;
}
