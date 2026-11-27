#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { handleCliUtilityFlags } from './cli.js';
import { loadConfig } from './config.js';
import { SafeLogger } from './security.js';
import { createBingMcpServer } from './server.js';
import { startStreamableHttpServer } from './transport/http.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const utilityExitCode = await handleCliUtilityFlags(argv, process.env);
  if (utilityExitCode !== null) {
    process.exit(utilityExitCode);
  }

  const config = loadConfig(process.env, argv);
  const logger = new SafeLogger([
    config.bingApiKey,
    config.indexNowApiKey,
    config.httpAuthToken,
  ]);

  if (config.transport === 'http') {
    const httpServer = await startStreamableHttpServer(config, logger);
    const shutdown = () => {
      logger.info('Shutting down Streamable HTTP server...');
      httpServer.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const { server, registrar } = createBingMcpServer(config, { logger });
  const summary = registrar.getSummary();
  logger.info(
    `Starting Bing Webmaster Tools MCP (stdio, mode=${config.safetyMode}, tools=${summary.registeredCount}/${summary.registeredCount + summary.skippedCount})`,
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[FATAL] ${message}\n`);
  process.stderr.write('Tip: run with --help, --init, or --doctor for setup guidance.\n');
  process.exit(1);
});
