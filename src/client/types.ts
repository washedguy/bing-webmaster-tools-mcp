export interface BingSite {
  Url: string;
  IsVerified?: boolean;
  AuthenticationCode?: string;
  DnsVerificationCode?: string;
  [key: string]: unknown;
}

export interface RankAndTrafficStat {
  Date: string | null;
  Clicks: number;
  Impressions: number;
  [key: string]: unknown;
}

export interface QueryStat {
  Date: string | null;
  Query: string;
  Clicks: number;
  Impressions: number;
  AvgClickPosition: number;
  AvgImpressionPosition: number;
  [key: string]: unknown;
}

export interface PageStat {
  Date: string | null;
  Query: string;
  Clicks: number;
  Impressions: number;
  AvgClickPosition: number;
  AvgImpressionPosition: number;
  [key: string]: unknown;
}

export interface KeywordStat {
  Date: string | null;
  Query?: string;
  Impressions: number;
  BroadImpressions?: number;
  [key: string]: unknown;
}

export interface CrawlStat {
  Date: string | null;
  CrawledPages: number;
  CrawlErrors: number;
  InIndex: number;
  InLinks: number;
  Code2xx?: number;
  Code301?: number;
  Code302?: number;
  Code4xx?: number;
  Code5xx?: number;
  BlockedByRobotsTxt?: number;
  ConnectionTimeout?: number;
  ContainsMalware?: number;
  DnsFailures?: number;
  [key: string]: unknown;
}

export interface DecodedCrawlIssue {
  code: string;
  bit: number;
  severity: 'critical' | 'warning' | 'info';
  description: string;
}

export interface UrlWithCrawlIssues {
  Url: string;
  HttpCode: number;
  InLinks: number;
  Issues: number;
  DecodedIssues?: DecodedCrawlIssue[];
  [key: string]: unknown;
}

export interface CrawlSettings {
  CrawlBoostAvailable?: boolean;
  CrawlBoostEnabled?: boolean;
  CrawlRate?: number[];
  [key: string]: unknown;
}

export interface UrlInfo {
  Url: string;
  HttpStatus: number;
  DocumentSize: number;
  DiscoveryDate: string | null;
  LastCrawledDate: string | null;
  IsPage: boolean;
  AnchorCount: number;
  TotalChildUrlCount: number;
  [key: string]: unknown;
}

export interface UrlTrafficInfo {
  Url: string;
  Clicks: number;
  Impressions: number;
  IsPage: boolean;
  [key: string]: unknown;
}

export interface LinkCount {
  Url: string;
  Count: number;
  [key: string]: unknown;
}

export interface LinkCountsResult {
  Links?: LinkCount[];
  TotalPages?: number;
  [key: string]: unknown;
}

export interface LinkDetail {
  AnchorText: string;
  Url: string;
  [key: string]: unknown;
}

export interface LinkDetailsResult {
  Details?: LinkDetail[];
  TotalPages?: number;
  [key: string]: unknown;
}

export interface FeedInfo {
  Url: string;
  Type: string;
  Status: string;
  Submitted: string | null;
  LastCrawled: string | null;
  UrlCount: number;
  FileSize: number;
  Compressed: boolean;
  [key: string]: unknown;
}

export interface UrlSubmissionQuota {
  DailyQuota: number;
  MonthlyQuota: number;
  [key: string]: unknown;
}

export interface ContentSubmissionQuota {
  DailyQuota: number;
  MonthlyQuota: number;
  [key: string]: unknown;
}

export interface BlockedUrl {
  Url: string;
  Date?: string | null;
  EntityType?: number;
  RequestType?: number;
  DaysToExpire?: number;
  [key: string]: unknown;
}

export interface DeepLinkBlock {
  SearchUrl?: string;
  Market?: string;
  Url?: string;
  Date?: string | null;
  [key: string]: unknown;
}

export interface QueryParameter {
  Parameter: string;
  IsEnabled: boolean;
  Date?: string | null;
  Source?: number;
  [key: string]: unknown;
}

export interface CountryRegionSettings {
  Type: number;
  Url: string;
  TwoLetterIsoCountryName: string;
  [key: string]: unknown;
}

export interface SiteMove {
  SourceUrl: string;
  DestinationUrl: string;
  Date?: string | null;
  [key: string]: unknown;
}

export interface SiteRole {
  Email?: string;
  Role?: number;
  Site?: string;
  Date?: string | null;
  Expired?: boolean;
  [key: string]: unknown;
}

export interface FetchedUrl {
  Url: string;
  Date: string | null;
  Expired: boolean;
  Fetched: boolean;
  [key: string]: unknown;
}

export interface FetchedUrlDetails {
  Url: string;
  Date: string | null;
  Status: string;
  Document: string;
  Headers: string;
  [key: string]: unknown;
}
