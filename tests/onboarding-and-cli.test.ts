import { describe, expect, it } from 'vitest';
import { formatHelpText, formatInitSnippets } from '../src/cli.js';
import { buildSetupGuide } from '../src/tools/onboarding.js';

describe('Onboarding guides & CLI helpers', () => {
  it('returns structured English guides for all supported topics', () => {
    const topics = [
      'quickstart',
      'indexnow',
      'safety_modes',
      'http_transport',
      'ai_performance_csv',
    ] as const;

    for (const topic of topics) {
      const guide = buildSetupGuide(topic);
      expect(guide.topic).toBe(topic);
      expect(typeof guide.title).toBe('string');
    }

    const indexNowGuide = buildSetupGuide('indexnow');
    expect(Array.isArray(indexNowGuide.steps)).toBe(true);
    expect(indexNowGuide.whenToUseWhat).toBeDefined();
  });

  it('formats CLI help and init snippets without leaking secrets', () => {
    const help = formatHelpText();
    expect(help).toContain('--doctor');
    expect(help).toContain('--init');
    expect(help).toContain('BING_WEBMASTER_API_KEY');
    expect(help).toContain('INDEXNOW_API_KEY');

    const init = formatInitSnippets();
    expect(init).toContain('YOUR_BING_WEBMASTER_API_KEY');
    expect(init).toContain('@washedguy/bing-webmaster-tools-mcp');
    expect(init).toContain('INDEXNOW_API_KEY');
    expect(init).toContain('claude mcp add');
  });
});
