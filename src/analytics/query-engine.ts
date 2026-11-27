export interface DatedMetricRow {
  Date?: string | null;
  Query?: string;
  Clicks?: number;
  Impressions?: number;
  AvgClickPosition?: number;
  AvgImpressionPosition?: number;
  [key: string]: unknown;
}

export interface AggregatedMetricRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  avgClickPosition: number | null;
  avgImpressionPosition: number | null;
  daysSeen: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface AnalyticsQueryOptions {
  startDate?: string;
  endDate?: string;
  contains?: string;
  prefix?: string;
  minImpressions?: number;
  minClicks?: number;
  aggregate?: boolean;
  sortBy?: 'clicks' | 'impressions' | 'ctr' | 'avgImpressionPosition' | 'avgClickPosition' | 'date';
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function dateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return iso.slice(0, 10);
}

export function filterRowsByDate<T extends { Date?: string | null }>(
  rows: T[],
  startDate?: string,
  endDate?: string,
): T[] {
  if (!startDate && !endDate) return rows;
  return rows.filter((row) => {
    const d = dateOnly(row.Date);
    if (!d) return false;
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  });
}

export function aggregateByKey(rows: DatedMetricRow[]): AggregatedMetricRow[] {
  const map = new Map<
    string,
    {
      clicks: number;
      impressions: number;
      weightedClickPos: number;
      weightedImpPos: number;
      clickWeight: number;
      impWeight: number;
      days: Set<string>;
      firstDate: string | null;
      lastDate: string | null;
    }
  >();

  for (const row of rows) {
    const key = String(row.Query ?? '');
    if (!key) continue;

    let acc = map.get(key);
    if (!acc) {
      acc = {
        clicks: 0,
        impressions: 0,
        weightedClickPos: 0,
        weightedImpPos: 0,
        clickWeight: 0,
        impWeight: 0,
        days: new Set<string>(),
        firstDate: null,
        lastDate: null,
      };
      map.set(key, acc);
    }

    const clicks = Number(row.Clicks ?? 0);
    const impressions = Number(row.Impressions ?? 0);
    const clickPos = Number(row.AvgClickPosition ?? 0);
    const impPos = Number(row.AvgImpressionPosition ?? 0);

    acc.clicks += clicks;
    acc.impressions += impressions;
    if (clickPos > 0 && clicks > 0) {
      acc.weightedClickPos += clickPos * clicks;
      acc.clickWeight += clicks;
    }
    if (impPos > 0 && impressions > 0) {
      acc.weightedImpPos += impPos * impressions;
      acc.impWeight += impressions;
    }

    const d = dateOnly(row.Date);
    if (d) {
      acc.days.add(d);
      if (!acc.firstDate || d < acc.firstDate) acc.firstDate = d;
      if (!acc.lastDate || d > acc.lastDate) acc.lastDate = d;
    }
  }

  const results: AggregatedMetricRow[] = [];
  for (const [key, acc] of map.entries()) {
    const ctr = acc.impressions > 0 ? round((acc.clicks / acc.impressions) * 100, 2) : 0;
    results.push({
      key,
      clicks: acc.clicks,
      impressions: acc.impressions,
      ctr,
      avgClickPosition: acc.clickWeight > 0 ? round(acc.weightedClickPos / acc.clickWeight, 2) : null,
      avgImpressionPosition: acc.impWeight > 0 ? round(acc.weightedImpPos / acc.impWeight, 2) : null,
      daysSeen: acc.days.size,
      firstDate: acc.firstDate,
      lastDate: acc.lastDate,
    });
  }

  return results;
}

export function queryAnalyticsRows(
  rows: DatedMetricRow[],
  options: AnalyticsQueryOptions = {},
): {
  summary: {
    totalSourceRows: number;
    matchedRows: number;
    returnedRows: number;
    totalClicks: number;
    totalImpressions: number;
    avgCtrPercent: number;
    dateRange: { start: string | null; end: string | null };
  };
  items: unknown[];
  pagination: { limit: number; offset: number; hasMore: boolean };
} {
  const dateFiltered = filterRowsByDate(rows, options.startDate, options.endDate);
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
  const offset = Math.max(options.offset ?? 0, 0);
  const orderMult = options.order === 'asc' ? 1 : -1;

  if (options.aggregate !== false) {
    let aggregated = aggregateByKey(dateFiltered);

    if (options.contains) {
      const needle = options.contains.toLowerCase();
      aggregated = aggregated.filter((r) => r.key.toLowerCase().includes(needle));
    }
    if (options.prefix) {
      const pref = options.prefix.toLowerCase();
      aggregated = aggregated.filter((r) => r.key.toLowerCase().startsWith(pref));
    }
    if (options.minImpressions !== undefined) {
      aggregated = aggregated.filter((r) => r.impressions >= options.minImpressions!);
    }
    if (options.minClicks !== undefined) {
      aggregated = aggregated.filter((r) => r.clicks >= options.minClicks!);
    }

    const sortBy = options.sortBy ?? 'clicks';
    aggregated.sort((a, b) => {
      let va = 0;
      let vb = 0;
      switch (sortBy) {
        case 'impressions':
          va = a.impressions;
          vb = b.impressions;
          break;
        case 'ctr':
          va = a.ctr;
          vb = b.ctr;
          break;
        case 'avgImpressionPosition':
          va = a.avgImpressionPosition ?? 9999;
          vb = b.avgImpressionPosition ?? 9999;
          break;
        case 'avgClickPosition':
          va = a.avgClickPosition ?? 9999;
          vb = b.avgClickPosition ?? 9999;
          break;
        case 'date':
          return ((a.lastDate ?? '').localeCompare(b.lastDate ?? '')) * orderMult;
        case 'clicks':
        default:
          va = a.clicks;
          vb = b.clicks;
          break;
      }
      return (va - vb) * orderMult;
    });

    const totalClicks = aggregated.reduce((s, r) => s + r.clicks, 0);
    const totalImpressions = aggregated.reduce((s, r) => s + r.impressions, 0);
    const sliced = aggregated.slice(offset, offset + limit);

    let minDate: string | null = null;
    let maxDate: string | null = null;
    for (const r of aggregated) {
      if (r.firstDate && (!minDate || r.firstDate < minDate)) minDate = r.firstDate;
      if (r.lastDate && (!maxDate || r.lastDate > maxDate)) maxDate = r.lastDate;
    }

    return {
      summary: {
        totalSourceRows: rows.length,
        matchedRows: aggregated.length,
        returnedRows: sliced.length,
        totalClicks,
        totalImpressions,
        avgCtrPercent: totalImpressions > 0 ? round((totalClicks / totalImpressions) * 100, 2) : 0,
        dateRange: { start: minDate, end: maxDate },
      },
      items: sliced,
      pagination: {
        limit,
        offset,
        hasMore: offset + sliced.length < aggregated.length,
      },
    };
  }

  // Raw (non-aggregated) daily rows
  let filtered = dateFiltered.map((r) => {
    const clicks = Number(r.Clicks ?? 0);
    const impressions = Number(r.Impressions ?? 0);
    return {
      ...r,
      ctr: impressions > 0 ? round((clicks / impressions) * 100, 2) : 0,
    };
  });

  if (options.contains) {
    const needle = options.contains.toLowerCase();
    filtered = filtered.filter((r) => String(r.Query ?? '').toLowerCase().includes(needle));
  }
  if (options.prefix) {
    const pref = options.prefix.toLowerCase();
    filtered = filtered.filter((r) => String(r.Query ?? '').toLowerCase().startsWith(pref));
  }
  if (options.minImpressions !== undefined) {
    filtered = filtered.filter((r) => Number(r.Impressions ?? 0) >= options.minImpressions!);
  }
  if (options.minClicks !== undefined) {
    filtered = filtered.filter((r) => Number(r.Clicks ?? 0) >= options.minClicks!);
  }

  const sortBy = options.sortBy ?? 'date';
  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'clicks':
        return (Number(a.Clicks ?? 0) - Number(b.Clicks ?? 0)) * orderMult;
      case 'impressions':
        return (Number(a.Impressions ?? 0) - Number(b.Impressions ?? 0)) * orderMult;
      case 'ctr':
        return (a.ctr - b.ctr) * orderMult;
      case 'avgImpressionPosition':
        return (Number(a.AvgImpressionPosition ?? 9999) - Number(b.AvgImpressionPosition ?? 9999)) * orderMult;
      case 'avgClickPosition':
        return (Number(a.AvgClickPosition ?? 9999) - Number(b.AvgClickPosition ?? 9999)) * orderMult;
      case 'date':
      default:
        return String(a.Date ?? '').localeCompare(String(b.Date ?? '')) * orderMult;
    }
  });

  const totalClicks = filtered.reduce((s, r) => s + Number(r.Clicks ?? 0), 0);
  const totalImpressions = filtered.reduce((s, r) => s + Number(r.Impressions ?? 0), 0);
  const sliced = filtered.slice(offset, offset + limit);

  const dates = filtered.map((r) => dateOnly(r.Date)).filter((d): d is string => Boolean(d)).sort();

  return {
    summary: {
      totalSourceRows: rows.length,
      matchedRows: filtered.length,
      returnedRows: sliced.length,
      totalClicks,
      totalImpressions,
      avgCtrPercent: totalImpressions > 0 ? round((totalClicks / totalImpressions) * 100, 2) : 0,
      dateRange: { start: dates[0] ?? null, end: dates[dates.length - 1] ?? null },
    },
    items: sliced,
    pagination: {
      limit,
      offset,
      hasMore: offset + sliced.length < filtered.length,
    },
  };
}

export interface PeriodComparisonItem {
  key: string;
  currentClicks: number;
  previousClicks: number;
  clicksDelta: number;
  clicksDeltaPercent: number | null;
  currentImpressions: number;
  previousImpressions: number;
  impressionsDelta: number;
  currentAvgPosition: number | null;
  previousAvgPosition: number | null;
  positionDelta: number | null;
}

export function comparePeriods(
  rows: DatedMetricRow[],
  currentStart: string,
  currentEnd: string,
  previousStart: string,
  previousEnd: string,
  topN = 20,
): {
  totals: {
    current: { clicks: number; impressions: number; ctrPercent: number };
    previous: { clicks: number; impressions: number; ctrPercent: number };
    clicksDelta: number;
    clicksDeltaPercent: number | null;
    impressionsDelta: number;
    impressionsDeltaPercent: number | null;
  };
  topWinners: PeriodComparisonItem[];
  topLosers: PeriodComparisonItem[];
  newEntries: PeriodComparisonItem[];
  lostEntries: PeriodComparisonItem[];
} {
  const currentAgg = aggregateByKey(filterRowsByDate(rows, currentStart, currentEnd));
  const previousAgg = aggregateByKey(filterRowsByDate(rows, previousStart, previousEnd));

  const currentMap = new Map(currentAgg.map((r) => [r.key, r]));
  const previousMap = new Map(previousAgg.map((r) => [r.key, r]));
  const allKeys = new Set([...currentMap.keys(), ...previousMap.keys()]);

  const comparisons: PeriodComparisonItem[] = [];
  for (const key of allKeys) {
    const cur = currentMap.get(key);
    const prev = previousMap.get(key);
    const curClicks = cur?.clicks ?? 0;
    const prevClicks = prev?.clicks ?? 0;
    const curImp = cur?.impressions ?? 0;
    const prevImp = prev?.impressions ?? 0;
    const curPos = cur?.avgImpressionPosition ?? null;
    const prevPos = prev?.avgImpressionPosition ?? null;

    comparisons.push({
      key,
      currentClicks: curClicks,
      previousClicks: prevClicks,
      clicksDelta: curClicks - prevClicks,
      clicksDeltaPercent: prevClicks > 0 ? round(((curClicks - prevClicks) / prevClicks) * 100, 1) : null,
      currentImpressions: curImp,
      previousImpressions: prevImp,
      impressionsDelta: curImp - prevImp,
      currentAvgPosition: curPos,
      previousAvgPosition: prevPos,
      positionDelta: curPos !== null && prevPos !== null ? round(prevPos - curPos, 2) : null,
    });
  }

  const curTotalClicks = currentAgg.reduce((s, r) => s + r.clicks, 0);
  const curTotalImp = currentAgg.reduce((s, r) => s + r.impressions, 0);
  const prevTotalClicks = previousAgg.reduce((s, r) => s + r.clicks, 0);
  const prevTotalImp = previousAgg.reduce((s, r) => s + r.impressions, 0);

  return {
    totals: {
      current: {
        clicks: curTotalClicks,
        impressions: curTotalImp,
        ctrPercent: curTotalImp > 0 ? round((curTotalClicks / curTotalImp) * 100, 2) : 0,
      },
      previous: {
        clicks: prevTotalClicks,
        impressions: prevTotalImp,
        ctrPercent: prevTotalImp > 0 ? round((prevTotalClicks / prevTotalImp) * 100, 2) : 0,
      },
      clicksDelta: curTotalClicks - prevTotalClicks,
      clicksDeltaPercent:
        prevTotalClicks > 0 ? round(((curTotalClicks - prevTotalClicks) / prevTotalClicks) * 100, 1) : null,
      impressionsDelta: curTotalImp - prevTotalImp,
      impressionsDeltaPercent:
        prevTotalImp > 0 ? round(((curTotalImp - prevTotalImp) / prevTotalImp) * 100, 1) : null,
    },
    topWinners: [...comparisons]
      .filter((c) => c.clicksDelta > 0)
      .sort((a, b) => b.clicksDelta - a.clicksDelta)
      .slice(0, topN),
    topLosers: [...comparisons]
      .filter((c) => c.clicksDelta < 0)
      .sort((a, b) => a.clicksDelta - b.clicksDelta)
      .slice(0, topN),
    newEntries: [...comparisons]
      .filter((c) => c.previousImpressions === 0 && c.currentImpressions > 0)
      .sort((a, b) => b.currentClicks - a.currentClicks || b.currentImpressions - a.currentImpressions)
      .slice(0, topN),
    lostEntries: [...comparisons]
      .filter((c) => c.currentImpressions === 0 && c.previousImpressions > 0)
      .sort((a, b) => b.previousClicks - a.previousClicks || b.previousImpressions - a.previousImpressions)
      .slice(0, topN),
  };
}
