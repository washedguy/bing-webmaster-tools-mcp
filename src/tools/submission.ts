import { z } from 'zod';
import type { ContentSubmissionQuota, UrlSubmissionQuota } from '../client/types.js';
import { assertUrlBelongsToSite } from '../security.js';
import { httpUrlSchema, siteUrlSchema, type ToolRegistrar } from './registry.js';

const MAX_CONTENT_PAYLOAD_BYTES = 10 * 1024 * 1024; // 10 MB official Bing limit
const MAX_BING_BATCH_SIZE = 500;

export function registerSubmissionTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_url_submission_quota',
    title: 'Get URL Submission Quota',
    description:
      'Checks your remaining daily and monthly Bing URL submission quota before submitting URLs.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const quota = await bing.get<UrlSubmissionQuota>('GetUrlSubmissionQuota', { siteUrl });
      return { siteUrl, quota };
    },
  });

  registrar.register({
    name: 'submit_url',
    title: 'Submit Single URL',
    description:
      'Submits a single URL belonging to your verified site to Bing for indexing. Requires submit or full mode.',
    tier: 'submit',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('URL on the verified site to submit for indexing.'),
      dryRun: z.boolean().default(false).describe('Validate host match without calling Bing.'),
    },
    handler: async ({ siteUrl, url, dryRun }, { bing }) => {
      assertUrlBelongsToSite(url, siteUrl);
      if (dryRun) {
        return { dryRun: true, action: 'SubmitUrl', siteUrl, url };
      }
      await bing.post('SubmitUrl', { siteUrl, url });
      return { status: 'submitted', siteUrl, url };
    },
  });

  registrar.register({
    name: 'submit_url_batch',
    title: 'Submit URL Batch (Quota-Safe Auto-Chunking)',
    description:
      'Submits multiple URLs to Bing with automatic deduplication, host validation, quota pre-check, and automatic chunking into 500-URL batches. Requires submit or full mode.',
    tier: 'submit',
    inputSchema: {
      siteUrl: siteUrlSchema,
      urlList: z
        .array(httpUrlSchema)
        .min(1)
        .max(5000)
        .describe('List of URLs belonging to siteUrl to submit.'),
      skipQuotaCheck: z
        .boolean()
        .default(false)
        .describe('Skip the pre-flight GetUrlSubmissionQuota check (not recommended).'),
      dryRun: z
        .boolean()
        .default(false)
        .describe('Validate URLs and check quota without actually submitting.'),
    },
    handler: async ({ siteUrl, urlList, skipQuotaCheck, dryRun }, { bing }) => {
      const uniqueUrls = [...new Set(urlList)];
      for (const u of uniqueUrls) {
        assertUrlBelongsToSite(u, siteUrl);
      }

      let quota: UrlSubmissionQuota | undefined;
      if (!skipQuotaCheck) {
        quota = await bing.get<UrlSubmissionQuota>('GetUrlSubmissionQuota', { siteUrl });
        if (quota && typeof quota.DailyQuota === 'number' && uniqueUrls.length > quota.DailyQuota) {
          throw new Error(
            `Batch size (${uniqueUrls.length} unique URLs) exceeds remaining daily quota (${quota.DailyQuota}). Reduce the batch size or use IndexNow (indexnow_submit_urls) for high-volume instant indexing.`,
          );
        }
      }

      const chunks: string[][] = [];
      for (let i = 0; i < uniqueUrls.length; i += MAX_BING_BATCH_SIZE) {
        chunks.push(uniqueUrls.slice(i, i + MAX_BING_BATCH_SIZE));
      }

      if (dryRun) {
        return {
          dryRun: true,
          siteUrl,
          inputCount: urlList.length,
          uniqueCount: uniqueUrls.length,
          batchesPlanned: chunks.length,
          remainingQuota: quota ?? null,
        };
      }

      for (const chunk of chunks) {
        await bing.post('SubmitUrlBatch', { siteUrl, urlList: chunk });
      }

      return {
        status: 'submitted',
        siteUrl,
        inputCount: urlList.length,
        uniqueSubmittedCount: uniqueUrls.length,
        batchesSent: chunks.length,
        quotaBeforeSubmission: quota ?? null,
      };
    },
  });

  registrar.register({
    name: 'get_content_submission_quota',
    title: 'Get Content Submission Quota',
    description:
      'Checks your remaining daily and monthly quota for the Bing Content Submission API (SubmitContent).',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const quota = await bing.get<ContentSubmissionQuota>('GetContentSubmissionQuota', { siteUrl });
      return { siteUrl, quota };
    },
  });

  registrar.register({
    name: 'submit_content',
    title: 'Submit Raw Page Content (Content Submission API)',
    description:
      'Pushes raw HTTP response / HTML content and structured data directly to Bing for instant indexing without waiting for Bingbot (max 10 MB uncompressed). Requires submit or full mode.',
    tier: 'submit',
    inputSchema: {
      siteUrl: siteUrlSchema,
      url: httpUrlSchema.describe('Canonical URL of the page being submitted.'),
      httpMessage: z
        .string()
        .min(1)
        .describe(
          'Base64-encoded raw HTTP response message (status line + HTTP headers + blank line + HTML body).',
        ),
      structuredData: z
        .string()
        .default('')
        .describe('Optional base64-encoded structured data payload (JSON-LD / Microdata / RDFa).'),
      dynamicServing: z
        .enum(['0', '1', '2', '3', '4', '5'])
        .default('0')
        .describe('Dynamic serving flag: 0=All devices (default), 1=Desktop, 2=Mobile, etc.'),
      dryRun: z.boolean().default(false),
    },
    handler: async ({ siteUrl, url, httpMessage, structuredData, dynamicServing, dryRun }, { bing }) => {
      assertUrlBelongsToSite(url, siteUrl);

      const byteSize = Buffer.byteLength(httpMessage, 'utf8') + Buffer.byteLength(structuredData, 'utf8');
      if (byteSize > MAX_CONTENT_PAYLOAD_BYTES) {
        throw new Error(
          `Content payload (${byteSize} bytes) exceeds Bing's 10 MB limit (${MAX_CONTENT_PAYLOAD_BYTES} bytes).`,
        );
      }

      if (dryRun) {
        return { dryRun: true, action: 'SubmitContent', siteUrl, url, payloadBytes: byteSize };
      }

      await bing.post('SubmitContent', {
        siteUrl,
        url,
        httpMessage,
        structuredData,
        dynamicServing,
      });

      return { status: 'content_submitted', siteUrl, url, payloadBytes: byteSize };
    },
  });

  registrar.register({
    name: 'indexnow_submit_urls',
    title: 'Submit URLs via IndexNow',
    description:
      'Instantly notifies Bing and participating IndexNow search engines of URL updates (up to 10,000 URLs per call, no strict Bing daily quota). Requires INDEXNOW_API_KEY env var and submit or full mode.',
    tier: 'submit',
    inputSchema: {
      host: z
        .string()
        .min(1)
        .describe('Target website hostname (e.g. "www.example.com").'),
      urls: z
        .array(httpUrlSchema)
        .min(1)
        .max(10000)
        .describe('List of URLs on the host to notify via IndexNow.'),
      keyLocation: httpUrlSchema
        .optional()
        .describe('Optional override for the hosted IndexNow key file URL.'),
      dryRun: z.boolean().default(false),
    },
    handler: async ({ host, urls, keyLocation, dryRun }, { indexNow }) => {
      const uniqueUrls = [...new Set(urls)];
      if (dryRun) {
        return {
          dryRun: true,
          indexNowConfigured: indexNow.isConfigured(),
          host,
          uniqueCount: uniqueUrls.length,
        };
      }
      return indexNow.submitUrls(host, uniqueUrls, keyLocation);
    },
  });
}
