export type LeadBucket = 'target' | 'no_website' | 'filtered_big' | 'filtered_small';

export type AuditStatus = 'none' | 'pending' | 'running' | 'done' | 'error';

export type CrmStatus =
  | 'new'
  | 'in_progress'
  | 'called'
  | 'demo_sent'
  | 'negotiation'
  | 'rejected';

export type IssueTag =
  | 'NO_SSL'
  | 'SITE_DOWN'
  | 'MOBILE_BROKEN'
  | 'SLOW'
  | 'NO_MESSENGERS'
  | 'OLD_COPYRIGHT'
  | 'NO_FORM';

export type TabKey = 'hot' | 'target' | 'no_website' | 'filtered';

export type IssueFilterKey = 'mobile_broken' | 'ssl_or_down' | 'no_messengers' | 'slow';

export interface Lead {
  id: number;
  cid: string | null;
  title: string;
  address: string | null;
  phoneNumber: string | null;
  normalizedPhone: string | null;
  website: string | null;
  normalizedDomain: string | null;
  isSocial: boolean;
  rating: number;
  ratingCount: number;
  category: string | null;
  searchQuery: string | null;
  bucket: LeadBucket;
  auditStatus: AuditStatus;
  auditedAt: string | null;
  httpStatus: number | null;
  finalUrl: string | null;
  loadTimeMs: number | null;
  hasHttps: boolean | null;
  sslValid: boolean | null;
  sslError: string | null;
  siteDown: boolean;
  auditError: string | null;
  hasViewport: boolean | null;
  hasHorizontalOverflow: boolean | null;
  scrollWidth: number | null;
  innerWidth: number | null;
  screenshotPath: string | null;
  foundPhones: string[];
  foundTelegram: string[];
  foundWhatsapp: string[];
  foundEmails: string[];
  hasForm: boolean;
  detectedWidgets: string[];
  cms: string | null;
  copyrightYear: number | null;
  leadScore: number;
  issueTags: IssueTag[];
  crmStatus: CrmStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface FilterSettings {
  minReviews: number;
  maxReviews: number;
  minRating: number;
}

export interface DashboardCounts {
  total: number;
  inWork: number;
  hot: number;
  noWebsite: number;
  target: number;
  filtered: number;
}

export interface AuditProgress {
  running: boolean;
  total: number;
  completed: number;
  failed: number;
  activeCount: number;
  currentDomains: string[];
  lastFinishedAt: string | null;
}

export interface ImportResult {
  filesProcessed: number;
  totalParsed: number;
  imported: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  byBucket: Record<LeadBucket, number>;
  errors: string[];
}

export interface LeadsResponse {
  leads: Lead[];
  counts: DashboardCounts;
  queries: string[];
  pendingTargetCount: number;
  settings: FilterSettings;
}

export const CRM_STATUS_ORDER: CrmStatus[] = [
  'new',
  'in_progress',
  'called',
  'demo_sent',
  'negotiation',
  'rejected',
];

export const CRM_STATUS_LABELS: Record<CrmStatus, string> = {
  new: 'Новый',
  in_progress: 'В работе',
  called: 'Позвонил',
  demo_sent: 'Скинул демо',
  negotiation: 'Переговоры',
  rejected: 'Отказ',
};

export const ISSUE_TAG_LABELS: Record<IssueTag, string> = {
  NO_SSL: 'Нет SSL',
  SITE_DOWN: 'Упал',
  MOBILE_BROKEN: 'Кривая мобилка',
  SLOW: 'Медленный',
  NO_MESSENGERS: 'Нет WA/TG',
  OLD_COPYRIGHT: 'Старый год',
  NO_FORM: 'Нет формы',
};

export const BUCKET_LABELS: Record<LeadBucket, string> = {
  target: 'С сайтом',
  no_website: 'Без сайта',
  filtered_big: 'Крупная сеть',
  filtered_small: 'Мало отзывов / рейтинг',
};
