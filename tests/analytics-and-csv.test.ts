import { describe, expect, it } from 'vitest';
import { comparePeriods, queryAnalyticsRows } from '../src/analytics/query-engine.js';
import { parseAiPerformanceCsvContent } from '../src/tools/workflows.js';

const SAMPLE_ROWS = [
  { Date: '2026-10-01T00:00:00.000Z', Query: 'bing seo', Clicks: 10, Impressions: 100, AvgClickPosition: 2, AvgImpressionPosition: 3 },
  { Date: '2026-10-02T00:00:00.000Z', Query: 'bing seo', Clicks: 20, Impressions: 200, AvgClickPosition: 1, AvgImpressionPosition: 2 },
  { Date: '2026-10-02T00:00:00.000Z', Query: 'mcp server', Clicks: 5, Impressions: 500, AvgClickPosition: 6, AvgImpressionPosition: 8 },
  { Date: '2026-09-15T00:00:00.000Z', Query: 'bing seo', Clicks: 5, Impressions: 100, AvgClickPosition: 4, AvgImpressionPosition: 5 },
  { Date: '2026-09-15T00:00:00.000Z', Query: 'old keyword', Clicks: 15, Impressions: 150, AvgClickPosition: 2, AvgImpressionPosition: 3 },
];

describe('Local Analytics Query Engine', () => {
  it('filters by date range, aggregates by query, computes CTR and weighted position', () => {
    const res = queryAnalyticsRows(SAMPLE_ROWS, {
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      sortBy: 'clicks',
      order: 'desc',
    });

    expect(res.summary.matchedRows).toBe(2);
    expect(res.summary.totalClicks).toBe(35);
    expect(res.summary.totalImpressions).toBe(800);

    const first = res.items[0] as Record<string, unknown>;
    expect(first.key).toBe('bing seo');
    expect(first.clicks).toBe(30);
    expect(first.impressions).toBe(300);
    expect(first.ctr).toBe(10);
    // Weighted avg impression position: (3*100 + 2*200) / 300 = 2.33
    expect(first.avgImpressionPosition).toBe(2.33);
  });

  it('compares two periods and surfaces winners, losers, new and lost entries', () => {
    const diff = comparePeriods(
      SAMPLE_ROWS,
      '2026-10-01',
      '2026-10-31',
      '2026-09-01',
      '2026-09-30',
    );

    expect(diff.totals.current.clicks).toBe(35);
    expect(diff.totals.previous.clicks).toBe(20);
    expect(diff.totals.clicksDelta).toBe(15);
    expect(diff.topWinners[0]?.key).toBe('bing seo');
    expect(diff.topLosers[0]?.key).toBe('old keyword');
    expect(diff.newEntries[0]?.key).toBe('mcp server');
    expect(diff.lostEntries[0]?.key).toBe('old keyword');
  });
});

describe('AI Performance CSV local parser', () => {
  it('parses exported CSV, sums numeric columns, and sorts by citations', () => {
    const csv = [
      'Page URL,Citations,Citation Share',
      'https://example.com/a,12,4.5%',
      'https://example.com/b,48,18.2%',
      '"https://example.com/c,special",5,1.1%',
    ].join('\n');

    const result = parseAiPerformanceCsvContent(csv, 10);
    expect(result.totalRows).toBe(3);
    expect(result.numericTotals.Citations).toBe(65);
    expect(result.topRows[0]?.['Page URL']).toBe('https://example.com/b');
    expect(result.topRows[2]?.['Page URL']).toBe('https://example.com/c,special');
  });
});
