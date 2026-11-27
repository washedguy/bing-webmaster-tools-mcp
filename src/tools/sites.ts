import { z } from 'zod';
import type { BingSite, SiteMove, SiteRole } from '../client/types.js';
import {
  destructiveGuardSchema,
  httpUrlSchema,
  siteUrlSchema,
  type ToolRegistrar,
} from './registry.js';

export function registerSiteTools(registrar: ToolRegistrar): void {
  registrar.register({
    name: 'get_user_sites',
    title: 'List Verified Sites',
    description:
      'Lists all websites registered in your Bing Webmaster Tools account, including verification status and verification codes.',
    tier: 'readonly',
    inputSchema: {},
    handler: async (_args, { bing }) => {
      const sites = await bing.get<BingSite[]>('GetUserSites');
      return {
        count: Array.isArray(sites) ? sites.length : 0,
        sites: sites ?? [],
      };
    },
  });

  registrar.register({
    name: 'add_site',
    title: 'Add Site',
    description: 'Registers a new website in your Bing Webmaster Tools account. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      await bing.post('AddSite', { siteUrl });
      return {
        status: 'added',
        siteUrl,
        nextStep: 'Verify ownership via DNS/meta/file and call verify_site.',
      };
    },
  });

  registrar.register({
    name: 'verify_site',
    title: 'Verify Site Ownership',
    description: 'Triggers Bing ownership verification for a registered website. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const verified = await bing.post<boolean>('VerifySite', { siteUrl });
      return { siteUrl, verified };
    },
  });

  registrar.register({
    name: 'delete_site',
    title: 'Delete Site',
    description:
      'DESTRUCTIVE: Removes a website from your Bing Webmaster Tools account. Requires full mode and confirm=true.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      siteUrl: siteUrlSchema,
      ...destructiveGuardSchema,
    },
    handler: async ({ siteUrl, confirm, dryRun }, { bing }) => {
      if (dryRun) {
        return { dryRun: true, action: 'DeleteSite', siteUrl };
      }
      if (!confirm) {
        throw new Error(
          `Refused to delete site "${siteUrl}" without confirm=true. Pass confirm: true to proceed.`,
        );
      }
      await bing.post('DeleteSite', { siteUrl });
      return { status: 'deleted', siteUrl };
    },
  });

  registrar.register({
    name: 'get_site_roles',
    title: 'Get Site Roles',
    description: 'Retrieves delegated user roles and permissions configured for a site.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
      includeAllSubdomains: z
        .boolean()
        .default(false)
        .describe('Include roles inherited or assigned on subdomains.'),
    },
    handler: async ({ siteUrl, includeAllSubdomains }, { bing }) => {
      const roles = await bing.get<SiteRole[]>('GetSiteRoles', {
        siteUrl,
        includeAllSubdomains,
      });
      return { siteUrl, count: Array.isArray(roles) ? roles.length : 0, roles: roles ?? [] };
    },
  });

  registrar.register({
    name: 'add_site_roles',
    title: 'Add Site Role',
    description:
      'Delegates access to another user on a verified site. Roles: 0=Administrator, 1=ReadOnly, 2=ReadWrite. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      delegatedUrl: siteUrlSchema.describe('URL or subdomain scope for the delegated role.'),
      userEmail: z.string().email().describe('Email address of the user to grant access.'),
      authenticationCode: z.string().min(1).describe('Site authentication code from get_user_sites.'),
      isAdministrator: z.boolean().default(false),
      isReadOnly: z.boolean().default(true),
    },
    handler: async (args, { bing }) => {
      await bing.post('AddSiteRoles', args);
      return { status: 'role_added', siteUrl: args.siteUrl, userEmail: args.userEmail };
    },
  });

  registrar.register({
    name: 'remove_site_role',
    title: 'Remove Site Role',
    description:
      'DESTRUCTIVE: Revokes a delegated user role from a site. Requires full mode and confirm=true.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      siteUrl: siteUrlSchema,
      siteRole: z
        .record(z.unknown())
        .describe('SiteRole object returned by get_site_roles to revoke.'),
      ...destructiveGuardSchema,
    },
    handler: async ({ siteUrl, siteRole, confirm, dryRun }, { bing }) => {
      if (dryRun) {
        return { dryRun: true, action: 'RemoveSiteRole', siteUrl, siteRole };
      }
      if (!confirm) {
        throw new Error(
          'Refused to remove site role without confirm=true. Pass confirm: true to proceed.',
        );
      }
      await bing.post('RemoveSiteRole', { siteUrl, siteRole });
      return { status: 'role_removed', siteUrl };
    },
  });

  registrar.register({
    name: 'get_site_moves',
    title: 'Get Site Moves',
    description: 'Retrieves configured site moves / domain migrations for a verified site.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const moves = await bing.get<SiteMove[]>('GetSiteMoves', { siteUrl });
      return { siteUrl, count: Array.isArray(moves) ? moves.length : 0, moves: moves ?? [] };
    },
  });

  registrar.register({
    name: 'submit_site_move',
    title: 'Submit Site Move',
    description:
      'DESTRUCTIVE / HIGH-IMPACT: Notifies Bing that a site has permanently moved to a new domain/URL. Requires full mode and confirm=true.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      siteUrl: siteUrlSchema.describe('Current (source) verified site URL.'),
      siteMoveSettings: z
        .object({
          SourceUrl: httpUrlSchema,
          DestinationUrl: httpUrlSchema,
          MoveType: z.number().int().min(0).max(2).default(0),
          MoveScope: z.number().int().min(0).max(2).default(0),
        })
        .describe('SiteMoveSettings payload specifying source, destination, move type and scope.'),
      ...destructiveGuardSchema,
    },
    handler: async ({ siteUrl, siteMoveSettings, confirm, dryRun }, { bing }) => {
      if (dryRun) {
        return { dryRun: true, action: 'SubmitSiteMove', siteUrl, siteMoveSettings };
      }
      if (!confirm) {
        throw new Error(
          `Refused to submit permanent site move from "${siteMoveSettings.SourceUrl}" to "${siteMoveSettings.DestinationUrl}" without confirm=true.`,
        );
      }
      await bing.post('SubmitSiteMove', { siteUrl, siteMoveSettings });
      return { status: 'site_move_submitted', siteUrl, siteMoveSettings };
    },
  });

  registrar.register({
    name: 'get_connected_pages',
    title: 'Get Connected Pages',
    description: 'Lists connected pages (such as social profiles) linked to your verified site.',
    tier: 'readonly',
    inputSchema: {
      siteUrl: siteUrlSchema,
    },
    handler: async ({ siteUrl }, { bing }) => {
      const pages = await bing.get<string[]>('GetConnectedPages', { siteUrl });
      return { siteUrl, count: Array.isArray(pages) ? pages.length : 0, pages: pages ?? [] };
    },
  });

  registrar.register({
    name: 'add_connected_page',
    title: 'Add Connected Page',
    description: 'Associates a connected page (e.g. social profile) with a verified site. Requires full mode.',
    tier: 'full',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      siteUrl: siteUrlSchema,
      masterUrl: httpUrlSchema.describe('URL of the connected page to link.'),
    },
    handler: async ({ siteUrl, masterUrl }, { bing }) => {
      await bing.post('AddConnectedPage', { siteUrl, masterUrl });
      return { status: 'connected_page_added', siteUrl, masterUrl };
    },
  });
}
