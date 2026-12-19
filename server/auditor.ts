import { EventEmitter } from 'node:events';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { AuditProgress, IssueTag, Lead } from '../shared/types.ts';
import {
  SCREENSHOTS_DIR,
  getLeadById,
  getPendingTargetLeads,
  setLeadAuditStatus,
  updateLeadAuditResult,
} from './db.ts';
import { isPublicHostname, validateExternalAuditUrl } from './url-guard.ts';

const CONCURRENCY = 4;
const SITE_TIMEOUT_MS = 15_000;
const SECONDARY_SSL_TIMEOUT_MS = 12_000;
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const progressBus = new EventEmitter();
progressBus.setMaxListeners(100);

interface QueueState {
  running: boolean;
  stopRequested: boolean;
  queue: number[];
  queuedSet: Set<number>;
  activeDomains: Map<number, string>;
  total: number;
  completed: number;
  failed: number;
  lastFinishedAt: string | null;
  workerLoopPromise: Promise<void> | null;
}

const state: QueueState = {
  running: false,
  stopRequested: false,
  queue: [],
  queuedSet: new Set<number>(),
  activeDomains: new Map<number, string>(),
  total: 0,
  completed: 0,
  failed: 0,
  lastFinishedAt: null,
  workerLoopPromise: null,
};

export function getAuditProgress(): AuditProgress {
  return {
    running: state.running,
    total: state.total,
    completed: state.completed,
    failed: state.failed,
    activeCount: state.activeDomains.size,
    currentDomains: Array.from(state.activeDomains.values()),
    lastFinishedAt: state.lastFinishedAt,
  };
}

function emitProgress(): void {
  progressBus.emit('progress', getAuditProgress());
}

export function subscribeAuditProgress(listener: (p: AuditProgress) => void): () => void {
  progressBus.on('progress', listener);
  return () => {
    progressBus.off('progress', listener);
  };
}

function normalizeTargetUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function isSslErrorMessage(msg: string): boolean {
  return /ERR_CERT_|ERR_SSL_|ERR_TLS_|SSL_ERROR|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT/i.test(
    msg
  );
}

function extractErrorCode(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const netMatch = msg.match(/net::(ERR_[A-Z0-9_]+)/);
  if (netMatch) return netMatch[1];
  if (/Timeout \d+ms exceeded/i.test(msg)) return 'TIMEOUT_15S';
  return msg.split('\n')[0].slice(0, 180);
}

function formatReadableError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const code = extractErrorCode(err);
  if (code === 'TIMEOUT_15S') return 'Превышен таймаут загрузки 15 сек (TIMEOUT_15S)';
  if (code.startsWith('ERR_')) return `${code}: ${msg.split('\n')[0].slice(0, 180)}`;
  return msg.split('\n')[0].slice(0, 220);
}

interface DomInspectionResult {
  hasViewport: boolean;
  scrollWidth: number;
  innerWidth: number;
  hasHorizontalOverflow: boolean;
  foundPhones: string[];
  foundTelegram: string[];
  foundWhatsapp: string[];
  foundEmails: string[];
  hasForm: boolean;
  detectedWidgets: string[];
  cms: string;
  copyrightYear: number | null;
}

async function inspectDom(page: Page): Promise<DomInspectionResult> {
  const currentYear = new Date().getFullYear();

  return page.evaluate((maxYear: number) => {
    const viewportMeta = document.querySelector('meta[name="viewport" i]');
    const hasViewport = Boolean(viewportMeta && viewportMeta.getAttribute('content'));

    const innerWidth = window.innerWidth || 390;
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const scrollWidth = Math.max(
      docEl ? docEl.scrollWidth : 0,
      bodyEl ? bodyEl.scrollWidth : 0
    );
    const hasHorizontalOverflow = scrollWidth > innerWidth + 2;

    const html = docEl ? docEl.outerHTML : '';
    const htmlLower = html.toLowerCase();
    const bodyText = bodyEl ? bodyEl.innerText || '' : '';

    // Extract phones
    const phoneSet = new Set<string>();
    document.querySelectorAll('a[href^="tel:"]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const raw = href.replace(/^tel:/i, '').trim();
      const digits = raw.replace(/\D+/g, '');
      if (digits.length >= 10 && digits.length <= 12) {
        phoneSet.add(raw);
      }
    });
    const ruPhoneRegex = /(?:\+7|8)[\s\-(]*\d{3}[\s\-)]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}/g;
    const textPhones = bodyText.match(ruPhoneRegex) || [];
    for (const p of textPhones) {
      if (phoneSet.size >= 10) break;
      phoneSet.add(p.trim());
    }

    // Extract Telegram & WhatsApp
    const tgSet = new Set<string>();
    const waSet = new Set<string>();
    const emailSet = new Set<string>();

    document.querySelectorAll('a[href]').forEach((a) => {
      const href = (a.getAttribute('href') || '').trim();
      if (!href) return;
      const lower = href.toLowerCase();
      if (
        (lower.includes('t.me/') || lower.includes('telegram.me/')) &&
        !lower.includes('t.me/share')
      ) {
        tgSet.add(href);
      }
      if (
        lower.includes('wa.me/') ||
        lower.includes('api.whatsapp.com') ||
        lower.includes('whatsapp.com/send')
      ) {
        waSet.add(href);
      }
      if (lower.startsWith('mailto:')) {
        const email = href.replace(/^mailto:/i, '').split('?')[0].trim();
        if (email && email.includes('@')) emailSet.add(email);
      }
    });

    // Also inspect raw HTML for messenger links embedded in JS/widgets
    const tgHtmlMatches = html.match(/https?:\/\/(?:t\.me|telegram\.me)\/[A-Za-z0-9_+/=-]+/gi) || [];
    for (const m of tgHtmlMatches) {
      if (!m.toLowerCase().includes('/share')) tgSet.add(m);
    }
    const waHtmlMatches =
      html.match(/https?:\/\/(?:wa\.me|api\.whatsapp\.com|whatsapp\.com\/send)[^\s"'<>]+/gi) || [];
    for (const m of waHtmlMatches) {
      waSet.add(m);
    }

    // Fallback emails from text
    const emailMatches = bodyText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    for (const em of emailMatches) {
      if (emailSet.size >= 8) break;
      if (!/\.(png|jpg|jpeg|svg|webp|gif|css|js)$/i.test(em)) {
        emailSet.add(em.toLowerCase());
      }
    }

    // Forms and widgets
    const forms = Array.from(document.querySelectorAll('form'));
    const hasVisibleOrRealForm = forms.some((f) => {
      const inputs = f.querySelectorAll('input:not([type="hidden"]), textarea, select');
      // Exclude standalone search-only forms
      const isSearchOnly =
        inputs.length === 1 &&
        (inputs[0].getAttribute('type') === 'search' ||
          /search|поиск/i.test(inputs[0].getAttribute('name') || '') ||
          /search|поиск/i.test(inputs[0].getAttribute('placeholder') || ''));
      return inputs.length > 0 && !isSearchOnly;
    });

    const widgetSignatures: Array<{ name: string; re: RegExp }> = [
      { name: 'YCLIENTS', re: /yclients\.(com|ru)|n\d+\.yclients/i },
      { name: 'Altegio', re: /alteg\.io|altegio/i },
      { name: 'Bitrix24', re: /bitrix24\.|b24-widget|crm_form/i },
      { name: 'amoCRM', re: /amocrm\.|amoforms/i },
      { name: 'JivoSite', re: /jivosite|jivo\.ru|code\.jivo/i },
      { name: 'Envybox', re: /envybox|callbackkiller/i },
      { name: 'Marquiz', re: /marquiz/i },
      { name: 'Tilda Form', re: /t-form|tilda-forms/i },
    ];

    const detectedWidgets: string[] = [];
    for (const sig of widgetSignatures) {
      if (sig.re.test(html)) {
        detectedWidgets.push(sig.name);
      }
    }

    // CMS detection
    let cms = 'Самопис / неизвестно';
    if (/tilda\.cc|tildacdn\.com|t-records|allrecords/i.test(html)) {
      cms = 'Tilda';
    } else if (/wp-content\/|wp-includes\/|name=["']generator["'][^>]*wordpress/i.test(html)) {
      cms = 'WordPress';
    } else if (/bitrix\/templates\/|bitrix\/js\/|bx-panel/i.test(htmlLower)) {
      cms = 'Bitrix';
    } else if (/\/media\/jui\/|content=["']joomla!/i.test(html)) {
      cms = 'Joomla';
    } else if (/assets\/components\/|modx/i.test(htmlLower)) {
      cms = 'ModX';
    }

    // Copyright year in footer or tail of body text
    const footerEl = document.querySelector('footer, .footer, #footer, [class*="footer"]');
    const footerText = footerEl ? (footerEl as HTMLElement).innerText || '' : '';
    const tailText = bodyText.slice(-2500);
    const searchAreas = [footerText, tailText].filter(Boolean);

    let bestYear: number | null = null;
    for (const area of searchAreas) {
      const copyrightLines = area.match(/(?:©|&copy;|copyright|\(c\))[^\n]{0,60}/gi) || [];
      for (const line of copyrightLines) {
        const years = line.match(/\b(199\d|20[0-3]\d)\b/g) || [];
        for (const yStr of years) {
          const y = Number(yStr);
          if (y >= 1995 && y <= maxYear + 1) {
            if (bestYear === null || y > bestYear) bestYear = y;
          }
        }
      }
      if (bestYear !== null) break;
    }

    return {
      hasViewport,
      scrollWidth,
      innerWidth,
      hasHorizontalOverflow,
      foundPhones: Array.from(phoneSet).slice(0, 10),
      foundTelegram: Array.from(tgSet).slice(0, 8),
      foundWhatsapp: Array.from(waSet).slice(0, 8),
      foundEmails: Array.from(emailSet).slice(0, 8),
      hasForm: hasVisibleOrRealForm,
      detectedWidgets,
      cms,
      copyrightYear: bestYear,
    };
  }, currentYear);
}

const HEAVY_MEDIA_EXT_RE = /\.(?:mp4|webm|ogg|ogv|mov|avi|mkv|mp3|wav|flac)(?:[?#]|$)/i;

async function createMobileContext(browser: Browser, ignoreHTTPSErrors: boolean): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    userAgent: MOBILE_USER_AGENT,
    locale: 'ru-RU',
    ignoreHTTPSErrors,
  });

  // SSRF redirect/subresource defense + media stream abort for audit speed
  await context.route('**/*', async (route) => {
    const req = route.request();
    const rawUrl = req.url();

    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
      await route.continue();
      return;
    }

    const resourceType = req.resourceType();
    if (resourceType === 'media' || HEAVY_MEDIA_EXT_RE.test(rawUrl)) {
      await route.abort('aborted');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      await route.abort('blockedbyclient');
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      await route.abort('blockedbyclient');
      return;
    }

    const safe = await isPublicHostname(parsed.hostname);
    if (!safe) {
      await route.abort('blockedbyclient');
      return;
    }

    await route.continue();
  });

  return context;
}

async function auditSingleLead(browser: Browser, lead: Lead): Promise<void> {
  const domainLabel = lead.normalizedDomain || lead.website || lead.title;
  state.activeDomains.set(lead.id, domainLabel);
  setLeadAuditStatus(lead.id, 'running');
  emitProgress();

  const urlValidation = lead.website
    ? await validateExternalAuditUrl(lead.website)
    : { ok: false as const, reason: 'URL сайта отсутствует' };

  if (!urlValidation.ok) {
    updateLeadAuditResult(lead.id, {
      auditStatus: 'error',
      auditedAt: new Date().toISOString(),
      httpStatus: null,
      finalUrl: null,
      loadTimeMs: null,
      hasHttps: null,
      sslValid: null,
      sslError: null,
      siteDown: true,
      auditError: urlValidation.reason,
      hasViewport: null,
      hasHorizontalOverflow: null,
      scrollWidth: null,
      innerWidth: null,
      screenshotPath: null,
      foundPhones: [],
      foundTelegram: [],
      foundWhatsapp: [],
      foundEmails: [],
      hasForm: false,
      detectedWidgets: [],
      cms: null,
      copyrightYear: null,
      leadScore: 65,
      issueTags: ['SITE_DOWN', 'NO_MESSENGERS', 'NO_FORM'],
    });
    state.activeDomains.delete(lead.id);
    state.completed += 1;
    state.failed += 1;
    emitProgress();
    return;
  }

  const targetUrl = urlValidation.url;

  let httpStatus: number | null = null;
  let finalUrl: string | null = null;
  let loadTimeMs: number | null = null;
  let hasHttps: boolean | null = null;
  let sslValid: boolean | null = null;
  let sslError: string | null = null;
  let siteDown = false;
  let auditError: string | null = null;
  let domLoaded = false;
  let domResult: DomInspectionResult | null = null;
  let screenshotPath: string | null = null;

  let primaryContext: BrowserContext | null = null;
  let secondaryContext: BrowserContext | null = null;

  try {
    primaryContext = await createMobileContext(browser, false);
    const page = await primaryContext.newPage();
    page.setDefaultTimeout(SITE_TIMEOUT_MS);

    const startTime = Date.now();
    let inspectedPage: Page | null = null;

    try {
      const response = await page.goto(targetUrl, {
        waitUntil: 'load',
        timeout: SITE_TIMEOUT_MS,
      });
      loadTimeMs = Date.now() - startTime;
      httpStatus = response ? response.status() : null;
      finalUrl = page.url();
      hasHttps = finalUrl.startsWith('https://');
      sslValid = hasHttps ? true : false;
      if (httpStatus !== null && httpStatus >= 500) {
        siteDown = true;
        auditError = `Сервер вернул HTTP ${httpStatus}`;
      }
      domLoaded = true;
      inspectedPage = page;
    } catch (err) {
      loadTimeMs = Date.now() - startTime;
      const rawMsg = err instanceof Error ? err.message : String(err);

      if (isSslErrorMessage(rawMsg)) {
        hasHttps = true;
        sslValid = false;
        sslError = extractErrorCode(err);
        auditError = formatReadableError(err);

        // Close strict context and try secondary inspection with ignoreHTTPSErrors so we still capture mobile layout & screenshot
        await primaryContext.close().catch(() => {});
        primaryContext = null;

        try {
          secondaryContext = await createMobileContext(browser, true);
          const secPage = await secondaryContext.newPage();
          secPage.setDefaultTimeout(SECONDARY_SSL_TIMEOUT_MS);
          const secStart = Date.now();
          const secResp = await secPage.goto(targetUrl, {
            waitUntil: 'load',
            timeout: SECONDARY_SSL_TIMEOUT_MS,
          });
          loadTimeMs = Date.now() - secStart;
          httpStatus = secResp ? secResp.status() : null;
          finalUrl = secPage.url();
          if (httpStatus !== null && httpStatus >= 500) {
            siteDown = true;
          }
          domLoaded = true;
          inspectedPage = secPage;
        } catch (secErr) {
          siteDown = true;
          if (!auditError) auditError = formatReadableError(secErr);
        }
      } else {
        siteDown = true;
        auditError = formatReadableError(err);
        // If navigation partially committed an HTTP URL before timing out, note finalUrl if non-blank
        const currentUrl = page.url();
        if (currentUrl && currentUrl !== 'about:blank') {
          finalUrl = currentUrl;
          hasHttps = currentUrl.startsWith('https://');
        }
      }
    }

    if (domLoaded && inspectedPage) {
      await inspectedPage.waitForTimeout(400);
      try {
        domResult = await inspectDom(inspectedPage);
      } catch (domErr) {
        if (!auditError) auditError = formatReadableError(domErr);
      }

      try {
        const filename = `${lead.id}.jpg`;
        const absPath = path.join(SCREENSHOTS_DIR, filename);
        await inspectedPage.screenshot({
          path: absPath,
          type: 'jpeg',
          quality: 75,
          fullPage: false,
        });
        screenshotPath = `screenshots/${filename}`;
      } catch {
        // Screenshot capture failed; leave null
      }
    }
  } finally {
    if (primaryContext) await primaryContext.close().catch(() => {});
    if (secondaryContext) await secondaryContext.close().catch(() => {});
  }

  const foundPhones = domResult?.foundPhones ?? [];
  const foundTelegram = domResult?.foundTelegram ?? [];
  const foundWhatsapp = domResult?.foundWhatsapp ?? [];
  const foundEmails = domResult?.foundEmails ?? [];
  const hasForm = domResult?.hasForm ?? false;
  const detectedWidgets = domResult?.detectedWidgets ?? [];
  const cms = domResult?.cms ?? null;
  const copyrightYear = domResult?.copyrightYear ?? null;
  const hasViewport = domResult ? domResult.hasViewport : null;
  const hasHorizontalOverflow = domResult ? domResult.hasHorizontalOverflow : null;
  const scrollWidth = domResult ? domResult.scrollWidth : null;
  const innerWidth = domResult ? domResult.innerWidth : null;

  // Compute score & issue tags strictly per specification
  const issueTags: IssueTag[] = [];
  let score = 0;

  const isDown = siteDown || (httpStatus !== null && httpStatus >= 500);
  const isSslBroken = sslValid === false || hasHttps === false;

  if (isDown) issueTags.push('SITE_DOWN');
  if (isSslBroken) issueTags.push('NO_SSL');
  if (isDown || isSslBroken) {
    score += 40;
  }

  if (domResult && (!domResult.hasViewport || domResult.hasHorizontalOverflow)) {
    score += 30;
    issueTags.push('MOBILE_BROKEN');
  }

  if (loadTimeMs !== null && loadTimeMs > 3500) {
    score += 15;
    issueTags.push('SLOW');
  }

  if (foundTelegram.length === 0 && foundWhatsapp.length === 0) {
    score += 15;
    issueTags.push('NO_MESSENGERS');
  }

  if (copyrightYear !== null && copyrightYear < 2024) {
    score += 10;
    issueTags.push('OLD_COPYRIGHT');
  }

  if (!hasForm && detectedWidgets.length === 0) {
    score += 10;
    issueTags.push('NO_FORM');
  }

  const leadScore = Math.min(100, score);

  updateLeadAuditResult(lead.id, {
    auditStatus: siteDown ? 'error' : 'done',
    auditedAt: new Date().toISOString(),
    httpStatus,
    finalUrl,
    loadTimeMs,
    hasHttps,
    sslValid,
    sslError,
    siteDown,
    auditError,
    hasViewport,
    hasHorizontalOverflow,
    scrollWidth,
    innerWidth,
    screenshotPath,
    foundPhones,
    foundTelegram,
    foundWhatsapp,
    foundEmails,
    hasForm,
    detectedWidgets,
    cms,
    copyrightYear,
    leadScore,
    issueTags,
  });

  state.activeDomains.delete(lead.id);
  state.completed += 1;
  if (siteDown) state.failed += 1;
  emitProgress();
}

async function runWorkerLoop(): Promise<void> {
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const runWorker = async () => {
      while (true) {
        if (state.stopRequested) break;
        const nextId = state.queue.shift();
        if (nextId === undefined) break;
        state.queuedSet.delete(nextId);

        const lead = getLeadById(nextId);
        if (!lead) continue;

        try {
          await auditSingleLead(browser!, lead);
        } catch (err) {
          state.activeDomains.delete(lead.id);
          setLeadAuditStatus(lead.id, 'error');
          state.completed += 1;
          state.failed += 1;
          console.error(`Audit worker error for lead ${lead.id}:`, err);
          emitProgress();
        }
      }
    };

    const workers = Array.from({ length: CONCURRENCY }, () => runWorker());
    await Promise.all(workers);
  } catch (err) {
    console.error('Failed to run Playwright audit browser:', err);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    state.running = false;
    state.stopRequested = false;
    state.queue = [];
    state.queuedSet.clear();
    state.activeDomains.clear();
    state.lastFinishedAt = new Date().toISOString();
    state.workerLoopPromise = null;
    emitProgress();
  }
}

export function startBatchAudit(): { started: number; progress: AuditProgress } {
  const pending = getPendingTargetLeads();
  let added = 0;

  if (!state.running) {
    state.total = 0;
    state.completed = 0;
    state.failed = 0;
  }

  for (const lead of pending) {
    if (!state.queuedSet.has(lead.id) && !state.activeDomains.has(lead.id)) {
      state.queue.push(lead.id);
      state.queuedSet.add(lead.id);
      state.total += 1;
      added += 1;
    }
  }

  if (added > 0 && !state.running) {
    state.running = true;
    state.stopRequested = false;
    emitProgress();
    state.workerLoopPromise = runWorkerLoop();
  } else {
    emitProgress();
  }

  return { started: added, progress: getAuditProgress() };
}

export function enqueueSingleAudit(leadId: number): { queued: boolean; progress: AuditProgress } {
  const lead = getLeadById(leadId);
  if (!lead || !lead.website || !lead.website.trim()) {
    return { queued: false, progress: getAuditProgress() };
  }

  if (state.activeDomains.has(leadId) || state.queuedSet.has(leadId)) {
    return { queued: false, progress: getAuditProgress() };
  }

  if (!state.running) {
    state.total = 0;
    state.completed = 0;
    state.failed = 0;
  }

  setLeadAuditStatus(leadId, 'pending');
  state.queue.unshift(leadId);
  state.queuedSet.add(leadId);
  state.total += 1;

  if (!state.running) {
    state.running = true;
    state.stopRequested = false;
    emitProgress();
    state.workerLoopPromise = runWorkerLoop();
  } else {
    emitProgress();
  }

  return { queued: true, progress: getAuditProgress() };
}

export function stopAudit(): AuditProgress {
  if (!state.running) return getAuditProgress();
  state.stopRequested = true;
  // Clear not-yet-started items; they stay in 'pending' status in SQLite
  state.total = Math.max(state.completed + state.activeDomains.size, state.completed);
  state.queue = [];
  state.queuedSet.clear();
  emitProgress();
  return getAuditProgress();
}
