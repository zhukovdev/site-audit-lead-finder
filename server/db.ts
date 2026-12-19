import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  AuditStatus,
  CrmStatus,
  DashboardCounts,
  FilterSettings,
  IssueFilterKey,
  IssueTag,
  Lead,
  LeadBucket,
  TabKey,
} from '../shared/types.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');

const dbPath = process.env.AUTOLEAD_DB_PATH?.trim() || path.join(DATA_DIR, 'autolead.db');
if (dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

export const db = new Database(dbPath);
if (dbPath !== ':memory:') {
  db.pragma('journal_mode = WAL');
}
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');
db.pragma('temp_store = MEMORY');
db.pragma('foreign_keys = ON');

// Register Cyrillic-aware lowercase function for case-insensitive SQLite search
db.function('lower_cyr', (val: unknown) => {
  if (val === null || val === undefined) return '';
  return String(val).toLocaleLowerCase('ru-RU');
});

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cid TEXT,
    title TEXT NOT NULL,
    address TEXT,
    phone_number TEXT,
    normalized_phone TEXT,
    website TEXT,
    normalized_domain TEXT,
    is_social INTEGER NOT NULL DEFAULT 0,
    rating REAL NOT NULL DEFAULT 0,
    rating_count INTEGER NOT NULL DEFAULT 0,
    category TEXT,
    search_query TEXT,
    bucket TEXT NOT NULL,
    audit_status TEXT NOT NULL DEFAULT 'none',
    audited_at TEXT,
    http_status INTEGER,
    final_url TEXT,
    load_time_ms INTEGER,
    has_https INTEGER,
    ssl_valid INTEGER,
    ssl_error TEXT,
    site_down INTEGER NOT NULL DEFAULT 0,
    audit_error TEXT,
    has_viewport INTEGER,
    has_horizontal_overflow INTEGER,
    scroll_width INTEGER,
    inner_width INTEGER,
    screenshot_path TEXT,
    found_phones TEXT NOT NULL DEFAULT '[]',
    found_telegram TEXT NOT NULL DEFAULT '[]',
    found_whatsapp TEXT NOT NULL DEFAULT '[]',
    found_emails TEXT NOT NULL DEFAULT '[]',
    has_form INTEGER NOT NULL DEFAULT 0,
    detected_widgets TEXT NOT NULL DEFAULT '[]',
    cms TEXT,
    copyright_year INTEGER,
    lead_score INTEGER NOT NULL DEFAULT 0,
    issue_tags TEXT NOT NULL DEFAULT '[]',
    crm_status TEXT NOT NULL DEFAULT 'new',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_leads_cid ON leads(cid);
  CREATE INDEX IF NOT EXISTS idx_leads_domain ON leads(normalized_domain);
  CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(normalized_phone);
  CREATE INDEX IF NOT EXISTS idx_leads_bucket ON leads(bucket);
  CREATE INDEX IF NOT EXISTS idx_leads_score ON leads(lead_score);
  CREATE INDEX IF NOT EXISTS idx_leads_audit_status ON leads(audit_status);
  CREATE INDEX IF NOT EXISTS idx_leads_crm_status ON leads(crm_status);
  CREATE INDEX IF NOT EXISTS idx_leads_bucket_score ON leads(bucket, lead_score DESC);
`);

// Crash recovery: reset any rows left in 'running' state back to 'pending'
db.prepare(`UPDATE leads SET audit_status = 'pending' WHERE audit_status = 'running'`).run();

const DEFAULT_SETTINGS: FilterSettings = {
  minReviews: 15,
  maxReviews: 800,
  minRating: 4.0,
};

const insertSettingIfMissing = db.prepare(
  `INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`
);
insertSettingIfMissing.run('min_reviews', String(DEFAULT_SETTINGS.minReviews));
insertSettingIfMissing.run('max_reviews', String(DEFAULT_SETTINGS.maxReviews));
insertSettingIfMissing.run('min_rating', String(DEFAULT_SETTINGS.minRating));

export function getSettings(): FilterSettings {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const minReviews = Number(map.get('min_reviews'));
  const maxReviews = Number(map.get('max_reviews'));
  const minRating = Number(map.get('min_rating'));
  return {
    minReviews: Number.isFinite(minReviews) ? minReviews : DEFAULT_SETTINGS.minReviews,
    maxReviews: Number.isFinite(maxReviews) ? maxReviews : DEFAULT_SETTINGS.maxReviews,
    minRating: Number.isFinite(minRating) ? minRating : DEFAULT_SETTINGS.minRating,
  };
}

export function saveSettings(next: FilterSettings): FilterSettings {
  const sanitized: FilterSettings = {
    minReviews: Math.max(0, Math.round(next.minReviews)),
    maxReviews: Math.max(1, Math.round(next.maxReviews)),
    minRating: Math.min(5, Math.max(0, Math.round(next.minRating * 10) / 10)),
  };
  if (sanitized.maxReviews < sanitized.minReviews) {
    sanitized.maxReviews = sanitized.minReviews;
  }
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  const tx = db.transaction((s: FilterSettings) => {
    upsert.run('min_reviews', String(s.minReviews));
    upsert.run('max_reviews', String(s.maxReviews));
    upsert.run('min_rating', String(s.minRating));
  });
  tx(sanitized);
  return sanitized;
}

interface LeadRow {
  id: number;
  cid: string | null;
  title: string;
  address: string | null;
  phone_number: string | null;
  normalized_phone: string | null;
  website: string | null;
  normalized_domain: string | null;
  is_social: number;
  rating: number;
  rating_count: number;
  category: string | null;
  search_query: string | null;
  bucket: LeadBucket;
  audit_status: AuditStatus;
  audited_at: string | null;
  http_status: number | null;
  final_url: string | null;
  load_time_ms: number | null;
  has_https: number | null;
  ssl_valid: number | null;
  ssl_error: string | null;
  site_down: number;
  audit_error: string | null;
  has_viewport: number | null;
  has_horizontal_overflow: number | null;
  scroll_width: number | null;
  inner_width: number | null;
  screenshot_path: string | null;
  found_phones: string;
  found_telegram: string;
  found_whatsapp: string;
  found_emails: string;
  has_form: number;
  detected_widgets: string;
  cms: string | null;
  copyright_year: number | null;
  lead_score: number;
  issue_tags: string;
  crm_status: CrmStatus;
  notes: string;
  created_at: string;
  updated_at: string;
}

function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function toNullableBool(v: number | null): boolean | null {
  if (v === null || v === undefined) return null;
  return v === 1;
}

export function rowToLead(row: LeadRow): Lead {
  return {
    id: row.id,
    cid: row.cid,
    title: row.title,
    address: row.address,
    phoneNumber: row.phone_number,
    normalizedPhone: row.normalized_phone,
    website: row.website,
    normalizedDomain: row.normalized_domain,
    isSocial: row.is_social === 1,
    rating: row.rating,
    ratingCount: row.rating_count,
    category: row.category,
    searchQuery: row.search_query,
    bucket: row.bucket,
    auditStatus: row.audit_status,
    auditedAt: row.audited_at,
    httpStatus: row.http_status,
    finalUrl: row.final_url,
    loadTimeMs: row.load_time_ms,
    hasHttps: toNullableBool(row.has_https),
    sslValid: toNullableBool(row.ssl_valid),
    sslError: row.ssl_error,
    siteDown: row.site_down === 1,
    auditError: row.audit_error,
    hasViewport: toNullableBool(row.has_viewport),
    hasHorizontalOverflow: toNullableBool(row.has_horizontal_overflow),
    scrollWidth: row.scroll_width,
    innerWidth: row.inner_width,
    screenshotPath: row.screenshot_path,
    foundPhones: parseJsonArray<string>(row.found_phones),
    foundTelegram: parseJsonArray<string>(row.found_telegram),
    foundWhatsapp: parseJsonArray<string>(row.found_whatsapp),
    foundEmails: parseJsonArray<string>(row.found_emails),
    hasForm: row.has_form === 1,
    detectedWidgets: parseJsonArray<string>(row.detected_widgets),
    cms: row.cms,
    copyrightYear: row.copyright_year,
    leadScore: row.lead_score,
    issueTags: parseJsonArray<IssueTag>(row.issue_tags),
    crmStatus: row.crm_status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface LeadQueryFilters {
  tab?: TabKey;
  search?: string;
  query?: string;
  crmStatus?: CrmStatus | '';
  issues?: IssueFilterKey[];
  sortBy?: 'score' | 'rating' | 'reviews' | 'loadTime' | 'created';
  sortDir?: 'asc' | 'desc';
}

export function getLeads(filters: LeadQueryFilters = {}): Lead[] {
  const where: string[] = [];
  const params: unknown[] = [];

  const tab = filters.tab ?? 'target';
  if (tab === 'hot') {
    where.push(`audit_status IN ('done', 'error') AND lead_score >= 50`);
  } else if (tab === 'target') {
    where.push(`bucket = 'target'`);
  } else if (tab === 'no_website') {
    where.push(`bucket = 'no_website'`);
  } else if (tab === 'filtered') {
    where.push(`bucket IN ('filtered_big', 'filtered_small')`);
  }

  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLocaleLowerCase('ru-RU')}%`;
    where.push(
      `(lower_cyr(title) LIKE ? OR lower_cyr(website) LIKE ? OR lower_cyr(normalized_domain) LIKE ? OR lower_cyr(phone_number) LIKE ? OR lower_cyr(normalized_phone) LIKE ? OR lower_cyr(address) LIKE ?)`
    );
    params.push(q, q, q, q, q, q);
  }

  if (filters.query && filters.query.trim()) {
    where.push(`search_query = ?`);
    params.push(filters.query.trim());
  }

  if (filters.crmStatus) {
    where.push(`crm_status = ?`);
    params.push(filters.crmStatus);
  }

  if (filters.issues && filters.issues.length > 0) {
    for (const issue of filters.issues) {
      if (issue === 'mobile_broken') {
        where.push(`issue_tags LIKE '%"MOBILE_BROKEN"%'`);
      } else if (issue === 'ssl_or_down') {
        where.push(`(issue_tags LIKE '%"NO_SSL"%' OR issue_tags LIKE '%"SITE_DOWN"%')`);
      } else if (issue === 'no_messengers') {
        where.push(`issue_tags LIKE '%"NO_MESSENGERS"%'`);
      } else if (issue === 'slow') {
        where.push(`issue_tags LIKE '%"SLOW"%'`);
      }
    }
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const dir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  let orderSql = '';
  switch (filters.sortBy) {
    case 'score':
      orderSql = `ORDER BY lead_score ${dir}, rating_count DESC, id DESC`;
      break;
    case 'rating':
      orderSql = `ORDER BY rating ${dir}, rating_count DESC, id DESC`;
      break;
    case 'reviews':
      orderSql = `ORDER BY rating_count ${dir}, rating DESC, id DESC`;
      break;
    case 'loadTime':
      orderSql = `ORDER BY COALESCE(load_time_ms, 999999) ${dir}, lead_score DESC, id DESC`;
      break;
    case 'created':
      orderSql = `ORDER BY created_at ${dir}, id ${dir}`;
      break;
    default:
      if (tab === 'hot' || tab === 'target') {
        orderSql = `ORDER BY lead_score DESC, rating_count DESC, id DESC`;
      } else {
        orderSql = `ORDER BY rating_count DESC, rating DESC, id DESC`;
      }
  }

  const sql = `SELECT * FROM leads ${whereSql} ${orderSql}`;
  const rows = db.prepare(sql).all(...params) as LeadRow[];
  return rows.map(rowToLead);
}

export function getLeadById(id: number): Lead | null {
  const row = db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id) as LeadRow | undefined;
  return row ? rowToLead(row) : null;
}

export function getDashboardCounts(): DashboardCounts {
  const row = db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN crm_status IN ('in_progress', 'called', 'demo_sent', 'negotiation') THEN 1 ELSE 0 END) AS in_work,
        SUM(CASE WHEN audit_status IN ('done', 'error') AND lead_score >= 50 THEN 1 ELSE 0 END) AS hot,
        SUM(CASE WHEN bucket = 'no_website' THEN 1 ELSE 0 END) AS no_website,
        SUM(CASE WHEN bucket = 'target' THEN 1 ELSE 0 END) AS target,
        SUM(CASE WHEN bucket IN ('filtered_big', 'filtered_small') THEN 1 ELSE 0 END) AS filtered
      FROM leads`
    )
    .get() as {
    total: number;
    in_work: number | null;
    hot: number | null;
    no_website: number | null;
    target: number | null;
    filtered: number | null;
  };

  return {
    total: row.total ?? 0,
    inWork: row.in_work ?? 0,
    hot: row.hot ?? 0,
    noWebsite: row.no_website ?? 0,
    target: row.target ?? 0,
    filtered: row.filtered ?? 0,
  };
}

export function getDistinctQueries(): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT search_query FROM leads WHERE search_query IS NOT NULL AND TRIM(search_query) != '' ORDER BY search_query ASC`
    )
    .all() as Array<{ search_query: string }>;
  return rows.map((r) => r.search_query);
}

export function getPendingTargetCount(): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM leads WHERE bucket = 'target' AND audit_status = 'pending'`)
    .get() as { cnt: number };
  return row.cnt ?? 0;
}

export function getPendingTargetLeads(): Lead[] {
  const rows = db
    .prepare(
      `SELECT * FROM leads WHERE bucket = 'target' AND audit_status = 'pending' ORDER BY rating_count DESC, id ASC`
    )
    .all() as LeadRow[];
  return rows.map(rowToLead);
}

export function updateLeadCrm(
  id: number,
  patch: { crmStatus?: CrmStatus; notes?: string }
): Lead | null {
  const existing = getLeadById(id);
  if (!existing) return null;

  const nextStatus = patch.crmStatus ?? existing.crmStatus;
  const nextNotes = patch.notes !== undefined ? patch.notes : existing.notes;
  const now = new Date().toISOString();

  db.prepare(`UPDATE leads SET crm_status = ?, notes = ?, updated_at = ? WHERE id = ?`).run(
    nextStatus,
    nextNotes,
    now,
    id
  );
  return getLeadById(id);
}

export function setLeadAuditStatus(id: number, status: AuditStatus): void {
  db.prepare(`UPDATE leads SET audit_status = ?, updated_at = ? WHERE id = ?`).run(
    status,
    new Date().toISOString(),
    id
  );
}

export interface AuditResultUpdate {
  auditStatus: AuditStatus;
  auditedAt: string;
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
}

export function updateLeadAuditResult(id: number, res: AuditResultUpdate): Lead | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE leads SET
      audit_status = ?,
      audited_at = ?,
      http_status = ?,
      final_url = ?,
      load_time_ms = ?,
      has_https = ?,
      ssl_valid = ?,
      ssl_error = ?,
      site_down = ?,
      audit_error = ?,
      has_viewport = ?,
      has_horizontal_overflow = ?,
      scroll_width = ?,
      inner_width = ?,
      screenshot_path = ?,
      found_phones = ?,
      found_telegram = ?,
      found_whatsapp = ?,
      found_emails = ?,
      has_form = ?,
      detected_widgets = ?,
      cms = ?,
      copyright_year = ?,
      lead_score = ?,
      issue_tags = ?,
      updated_at = ?
    WHERE id = ?`
  ).run(
    res.auditStatus,
    res.auditedAt,
    res.httpStatus,
    res.finalUrl,
    res.loadTimeMs,
    res.hasHttps === null ? null : res.hasHttps ? 1 : 0,
    res.sslValid === null ? null : res.sslValid ? 1 : 0,
    res.sslError,
    res.siteDown ? 1 : 0,
    res.auditError,
    res.hasViewport === null ? null : res.hasViewport ? 1 : 0,
    res.hasHorizontalOverflow === null ? null : res.hasHorizontalOverflow ? 1 : 0,
    res.scrollWidth,
    res.innerWidth,
    res.screenshotPath,
    JSON.stringify(res.foundPhones),
    JSON.stringify(res.foundTelegram),
    JSON.stringify(res.foundWhatsapp),
    JSON.stringify(res.foundEmails),
    res.hasForm ? 1 : 0,
    JSON.stringify(res.detectedWidgets),
    res.cms,
    res.copyrightYear,
    res.leadScore,
    JSON.stringify(res.issueTags),
    now,
    id
  );
  return getLeadById(id);
}

export function findDuplicateId(keys: {
  cid: string | null;
  normalizedDomain: string | null;
  normalizedPhone: string | null;
}): number | null {
  if (keys.cid) {
    const byCid = db.prepare(`SELECT id FROM leads WHERE cid = ? LIMIT 1`).get(keys.cid) as
      | { id: number }
      | undefined;
    if (byCid) return byCid.id;
  }
  if (keys.normalizedDomain) {
    const byDomain = db
      .prepare(`SELECT id FROM leads WHERE normalized_domain = ? LIMIT 1`)
      .get(keys.normalizedDomain) as { id: number } | undefined;
    if (byDomain) return byDomain.id;
  }
  if (keys.normalizedPhone) {
    const byPhone = db
      .prepare(`SELECT id FROM leads WHERE normalized_phone = ? LIMIT 1`)
      .get(keys.normalizedPhone) as { id: number } | undefined;
    if (byPhone) return byPhone.id;
  }
  return null;
}

export interface NewLeadInput {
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
}

const insertStmt = db.prepare(`
  INSERT INTO leads (
    cid, title, address, phone_number, normalized_phone,
    website, normalized_domain, is_social,
    rating, rating_count, category, search_query,
    bucket, audit_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

export function insertLead(input: NewLeadInput): number {
  const now = new Date().toISOString();
  const info = insertStmt.run(
    input.cid,
    input.title,
    input.address,
    input.phoneNumber,
    input.normalizedPhone,
    input.website,
    input.normalizedDomain,
    input.isSocial ? 1 : 0,
    input.rating,
    input.ratingCount,
    input.category,
    input.searchQuery,
    input.bucket,
    input.auditStatus,
    now,
    now
  );
  return Number(info.lastInsertRowid);
}

export function recalculateAllBuckets(
  settings: FilterSettings,
  classifier: (rating: number, ratingCount: number, website: string | null, s: FilterSettings) => {
    bucket: LeadBucket;
    isSocial: boolean;
  }
): void {
  const rows = db
    .prepare(`SELECT id, rating, rating_count, website, audit_status FROM leads`)
    .all() as Array<{
    id: number;
    rating: number;
    rating_count: number;
    website: string | null;
    audit_status: AuditStatus;
  }>;

  const updateStmt = db.prepare(
    `UPDATE leads SET bucket = ?, is_social = ?, audit_status = ?, updated_at = ? WHERE id = ?`
  );
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    for (const row of rows) {
      const { bucket, isSocial } = classifier(row.rating, row.rating_count, row.website, settings);
      let nextAuditStatus = row.audit_status;
      if (bucket === 'target' && row.audit_status === 'none') {
        nextAuditStatus = 'pending';
      } else if (bucket !== 'target' && row.audit_status === 'pending') {
        nextAuditStatus = 'none';
      }
      updateStmt.run(bucket, isSocial ? 1 : 0, nextAuditStatus, now, row.id);
    }
  });
  tx();
}
