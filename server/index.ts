import cors from 'cors';
import express from 'express';
import multer from 'multer';
import {
  CRM_STATUS_LABELS,
  CRM_STATUS_ORDER,
  ISSUE_TAG_LABELS,
  BUCKET_LABELS,
  type CrmStatus,
  type IssueFilterKey,
  type TabKey,
} from '../shared/types.ts';
import {
  enqueueSingleAudit,
  getAuditProgress,
  startBatchAudit,
  stopAudit,
  subscribeAuditProgress,
} from './auditor.ts';
import {
  SCREENSHOTS_DIR,
  getDashboardCounts,
  getDistinctQueries,
  getLeadById,
  getLeads,
  getPendingTargetCount,
  getSettings,
  recalculateAllBuckets,
  saveSettings,
  updateLeadCrm,
  type LeadQueryFilters,
} from './db.ts';
import { classifyLead, importSerperFiles } from './importer.ts';

const PORT = Number(process.env.PORT) || 3001;

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use('/screenshots', express.static(SCREENSHOTS_DIR));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 50,
  },
});

const VALID_TABS = new Set<TabKey>(['hot', 'target', 'no_website', 'filtered']);
const VALID_CRM = new Set<CrmStatus>(CRM_STATUS_ORDER);
const VALID_ISSUE_FILTERS = new Set<IssueFilterKey>([
  'mobile_broken',
  'ssl_or_down',
  'no_messengers',
  'slow',
]);
const VALID_SORT_BY = new Set(['score', 'rating', 'reviews', 'loadTime', 'created']);

function parseLeadFilters(query: express.Request['query']): LeadQueryFilters {
  const rawTab = typeof query.tab === 'string' ? (query.tab as TabKey) : 'target';
  const tab: TabKey = VALID_TABS.has(rawTab) ? rawTab : 'target';

  const search = typeof query.search === 'string' ? query.search : undefined;
  const searchQuery = typeof query.query === 'string' ? query.query : undefined;

  const rawCrm = typeof query.crmStatus === 'string' ? (query.crmStatus as CrmStatus) : '';
  const crmStatus = rawCrm && VALID_CRM.has(rawCrm) ? rawCrm : '';

  const rawIssues = typeof query.issues === 'string' ? query.issues : '';
  const issues = rawIssues
    .split(',')
    .map((s) => s.trim() as IssueFilterKey)
    .filter((s) => VALID_ISSUE_FILTERS.has(s));

  const rawSortBy = typeof query.sortBy === 'string' ? query.sortBy : undefined;
  const sortBy =
    rawSortBy && VALID_SORT_BY.has(rawSortBy)
      ? (rawSortBy as LeadQueryFilters['sortBy'])
      : undefined;
  const sortDir = query.sortDir === 'asc' ? 'asc' : query.sortDir === 'desc' ? 'desc' : undefined;

  return { tab, search, query: searchQuery, crmStatus, issues, sortBy, sortDir };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/leads', (req, res) => {
  const filters = parseLeadFilters(req.query);
  const leads = getLeads(filters);
  const counts = getDashboardCounts();
  const queries = getDistinctQueries();
  const pendingTargetCount = getPendingTargetCount();
  const settings = getSettings();

  res.json({
    leads,
    counts,
    queries,
    pendingTargetCount,
    settings,
  });
});

app.get('/api/leads/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID' });
    return;
  }
  const lead = getLeadById(id);
  if (!lead) {
    res.status(404).json({ error: 'Лид не найден' });
    return;
  }
  res.json(lead);
});

app.patch('/api/leads/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID' });
    return;
  }

  const body = req.body as { crmStatus?: unknown; notes?: unknown };
  const patch: { crmStatus?: CrmStatus; notes?: string } = {};

  if (body.crmStatus !== undefined) {
    if (typeof body.crmStatus !== 'string' || !VALID_CRM.has(body.crmStatus as CrmStatus)) {
      res.status(400).json({ error: 'Некорректный CRM-статус' });
      return;
    }
    patch.crmStatus = body.crmStatus as CrmStatus;
  }

  if (body.notes !== undefined) {
    if (typeof body.notes !== 'string') {
      res.status(400).json({ error: 'Некорректный формат заметок' });
      return;
    }
    patch.notes = body.notes;
  }

  const updated = updateLeadCrm(id, patch);
  if (!updated) {
    res.status(404).json({ error: 'Лид не найден' });
    return;
  }
  res.json(updated);
});

app.post('/api/import', upload.array('files', 50), (req, res) => {
  const uploadedFiles = req.files as Express.Multer.File[] | undefined;
  if (!uploadedFiles || uploadedFiles.length === 0) {
    res.status(400).json({ error: 'Файлы .json не переданы' });
    return;
  }

  const result = importSerperFiles(
    uploadedFiles.map((f) => ({
      originalname: f.originalname,
      buffer: f.buffer,
    }))
  );
  res.json(result);
});

app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.put('/api/settings', (req, res) => {
  const body = req.body as Partial<{ minReviews: unknown; maxReviews: unknown; minRating: unknown }>;
  const current = getSettings();
  const next = saveSettings({
    minReviews:
      typeof body.minReviews === 'number' && Number.isFinite(body.minReviews)
        ? body.minReviews
        : current.minReviews,
    maxReviews:
      typeof body.maxReviews === 'number' && Number.isFinite(body.maxReviews)
        ? body.maxReviews
        : current.maxReviews,
    minRating:
      typeof body.minRating === 'number' && Number.isFinite(body.minRating)
        ? body.minRating
        : current.minRating,
  });
  res.json(next);
});

app.post('/api/leads/recalculate', (req, res) => {
  const body = (req.body || {}) as Partial<{
    minReviews: unknown;
    maxReviews: unknown;
    minRating: unknown;
  }>;
  const current = getSettings();
  const nextSettings = saveSettings({
    minReviews:
      typeof body.minReviews === 'number' && Number.isFinite(body.minReviews)
        ? body.minReviews
        : current.minReviews,
    maxReviews:
      typeof body.maxReviews === 'number' && Number.isFinite(body.maxReviews)
        ? body.maxReviews
        : current.maxReviews,
    minRating:
      typeof body.minRating === 'number' && Number.isFinite(body.minRating)
        ? body.minRating
        : current.minRating,
  });

  recalculateAllBuckets(nextSettings, classifyLead);

  res.json({
    settings: nextSettings,
    counts: getDashboardCounts(),
    pendingTargetCount: getPendingTargetCount(),
  });
});

app.post('/api/audit/start', (_req, res) => {
  const result = startBatchAudit();
  res.json(result);
});

app.post('/api/audit/stop', (_req, res) => {
  const progress = stopAudit();
  res.json({ progress });
});

app.post('/api/audit/lead/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID' });
    return;
  }

  const lead = getLeadById(id);
  if (!lead) {
    res.status(404).json({ error: 'Лид не найден' });
    return;
  }

  if (!lead.website || !lead.website.trim()) {
    res.status(400).json({ error: 'У компании нет URL сайта для аудита' });
    return;
  }

  const result = enqueueSingleAudit(id);
  res.json(result);
});

app.get('/api/audit/status', (_req, res) => {
  res.json(getAuditProgress());
});

app.get('/api/audit/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (data: unknown) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent(getAuditProgress());

  const unsubscribe = subscribeAuditProgress((progress) => {
    sendEvent(progress);
  });

  const keepaliveTimer = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepaliveTimer);
    unsubscribe();
    res.end();
  });
});

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

app.get('/api/export.csv', (req, res) => {
  const filters = parseLeadFilters(req.query);
  const leads = getLeads(filters);

  const headers = [
    'ID',
    'Название',
    'Категория',
    'Запрос',
    'Корзина',
    'Адрес',
    'Телефон (Карты)',
    'Сайт',
    'Домен',
    'Рейтинг',
    'Отзывы',
    'Score',
    'Проблемы',
    'Статус аудита',
    'HTTP статус',
    'Время загрузки (мс)',
    'HTTPS',
    'SSL валиден',
    'Ошибка аудита',
    'Viewport',
    'Горизонт. перекос',
    'CMS',
    'Копирайт',
    'Телефоны на сайте',
    'Telegram',
    'WhatsApp',
    'Email',
    'Виджеты/формы',
    'CRM статус',
    'Заметки',
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const lead of leads) {
    const problemsText = lead.issueTags.map((t) => ISSUE_TAG_LABELS[t] || t).join('; ');
    const widgetsText = [
      ...(lead.hasForm ? ['Форма на сайте'] : []),
      ...lead.detectedWidgets,
    ].join('; ');

    const row = [
      lead.id,
      lead.title,
      lead.category ?? '',
      lead.searchQuery ?? '',
      BUCKET_LABELS[lead.bucket] || lead.bucket,
      lead.address ?? '',
      lead.phoneNumber ?? '',
      lead.website ?? '',
      lead.normalizedDomain ?? '',
      lead.rating || '',
      lead.ratingCount,
      lead.leadScore,
      problemsText,
      lead.auditStatus,
      lead.httpStatus ?? '',
      lead.loadTimeMs ?? '',
      lead.hasHttps === null ? '' : lead.hasHttps ? 'Да' : 'Нет',
      lead.sslValid === null ? '' : lead.sslValid ? 'Да' : 'Нет',
      lead.sslError || lead.auditError || '',
      lead.hasViewport === null ? '' : lead.hasViewport ? 'Да' : 'Нет',
      lead.hasHorizontalOverflow === null ? '' : lead.hasHorizontalOverflow ? 'Да' : 'Нет',
      lead.cms ?? '',
      lead.copyrightYear ?? '',
      lead.foundPhones.join('; '),
      lead.foundTelegram.join('; '),
      lead.foundWhatsapp.join('; '),
      lead.foundEmails.join('; '),
      widgetsText,
      CRM_STATUS_LABELS[lead.crmStatus] || lead.crmStatus,
      lead.notes,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  const csvBody = `\uFEFF${lines.join('\r\n')}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="autolead-export.csv"');
  res.send(csvBody);
});

app.listen(PORT, () => {
  console.log(`[AutoLead Auditor API] listening on http://localhost:${PORT}`);
});
