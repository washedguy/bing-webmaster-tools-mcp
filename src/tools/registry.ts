import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { AppConfig, SafetyTier } from '../config.js';
import type { BingWebmasterClient } from '../client/bing-client.js';
import type { IndexNowClient } from '../client/indexnow-client.js';
import { assertHttpUrl, isToolAllowedInMode, sanitizeSecrets } from '../security.js';

export interface ToolContext {
  config: AppConfig;
  bing: BingWebmasterClient;
  indexNow: IndexNowClient;
}

export interface ToolDefinition<TShape extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  tier: SafetyTier;
  annotations?: ToolAnnotations;
  inputSchema: TShape;
  handler: (args: z.infer<z.ZodObject<TShape>>, ctx: ToolContext) => Promise<unknown>;
}

export const siteUrlSchema = z
  .string()
  .min(1)
  .refine(
    (v) => {
      try {
        assertHttpUrl(v, 'siteUrl');
        return true;
      } catch {
        return false;
      }
    },
    { message: 'siteUrl must be a valid http:// or https:// URL (e.g. "https://example.com/")' },
  )
  .describe('Verified site root URL in Bing Webmaster Tools (e.g. "https://example.com/")');

export const httpUrlSchema = z
  .string()
  .min(1)
  .refine(
    (v) => {
      try {
        assertHttpUrl(v, 'url');
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid http:// or https:// URL' },
  );

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

export const destructiveGuardSchema = {
  confirm: z
    .boolean()
    .default(false)
    .describe('Safety guard: must be explicitly set to true to execute this destructive action.'),
  dryRun: z
    .boolean()
    .default(false)
    .describe('When true, validates inputs and previews the action without calling Bing.'),
};

export function jsonResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}

function defaultAnnotationsForTier(tier: SafetyTier): ToolAnnotations {
  if (tier === 'readonly') {
    return {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    };
  }
  if (tier === 'submit') {
    return {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    };
  }
  return {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  };
}

export class ToolRegistrar {
  private readonly registeredNames: string[] = [];
  private readonly skippedNames: Array<{ name: string; requiredMode: SafetyTier }> = [];

  constructor(
    private readonly server: McpServer,
    private readonly ctx: ToolContext,
  ) {}

  register<TShape extends z.ZodRawShape>(def: ToolDefinition<TShape>): void {
    if (!isToolAllowedInMode(def.tier, this.ctx.config.safetyMode)) {
      this.skippedNames.push({ name: def.name, requiredMode: def.tier });
      return;
    }

    const annotations: ToolAnnotations = {
      ...defaultAnnotationsForTier(def.tier),
      ...def.annotations,
    };

    const secrets = [this.ctx.config.bingApiKey, this.ctx.config.indexNowApiKey];

    this.server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations,
      },
      (async (args: unknown) => {
        try {
          const result = await def.handler(args as z.infer<z.ZodObject<TShape>>, this.ctx);
          return jsonResult(result);
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err);
          return errorResult(sanitizeSecrets(raw, secrets));
        }
      }) as never,
    );

    this.registeredNames.push(def.name);
  }

  getSummary(): {
    registeredCount: number;
    skippedCount: number;
    registeredTools: string[];
    skippedTools: Array<{ name: string; requiredMode: SafetyTier }>;
  } {
    return {
      registeredCount: this.registeredNames.length,
      skippedCount: this.skippedNames.length,
      registeredTools: [...this.registeredNames],
      skippedTools: [...this.skippedNames],
    };
  }
}
