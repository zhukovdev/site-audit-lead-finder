import type { FilterSettings, ImportResult, LeadBucket } from '../shared/types.ts';
import { db, findDuplicateId, getSettings, insertLead } from './db.ts';

const SOCIAL_AND_AGGREGATOR_DOMAINS = [
  'vk.com',
  'vk.ru',
  't.me',
  'telegram.me',
  'instagram.com',
  'taplink.cc',
  'taplink.ru',
  'taplink.at',
  'yandex.ru',
  'ya.ru',
  '2gis.ru',
  'avito.ru',
  'drive2.ru',
  'zoon.ru',
  'profi.ru',
  'whatsapp.com',
  'wa.me',
];

function extractHostname(urlStr: string | null | undefined): string | null {
  if (!urlStr) return null;
  const trimmed = urlStr.trim();
  if (!trimmed) return null;

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

export function isSocialOrAggregator(urlStr: string | null | undefined): boolean {
  const host = extractHostname(urlStr);
  if (!host) return false;
  if (host.includes('taplink')) return true;
  return SOCIAL_AND_AGGREGATOR_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

export function normalizeDomain(urlStr: string | null | undefined): string | null {
  const host = extractHostname(urlStr);
  if (!host) return null;
  if (isSocialOrAggregator(urlStr)) return null;
  return host;
}

export function normalizePhone(phoneStr: string | null | undefined): string | null {
  if (!phoneStr) return null;
  const digits = phoneStr.replace(/\D+/g, '');
  if (digits.length < 7) return null;
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  if (digits.length === 10 && /^[3489]/.test(digits)) {
    return `7${digits}`;
  }
  return digits;
}

export function classifyLead(
  rating: number,
  ratingCount: number,
  website: string | null | undefined,
  settings: FilterSettings
): { bucket: LeadBucket; isSocial: boolean } {
  const hasWebsiteStr = Boolean(website && website.trim().length > 0);
  const social = hasWebsiteStr ? isSocialOrAggregator(website) : false;

  if (ratingCount > settings.maxReviews) {
    return { bucket: 'filtered_big', isSocial: social };
  }

  if (
    ratingCount < settings.minReviews ||
    (rating > 0 && rating < settings.minRating) ||
    (rating === 0 && settings.minRating > 0)
  ) {
    return { bucket: 'filtered_small', isSocial: social };
  }

  if (!hasWebsiteStr || social) {
    return { bucket: 'no_website', isSocial: social };
  }

  return { bucket: 'target', isSocial: false };
}

interface RawSerperPlace {
  cid?: unknown;
  placeId?: unknown;
  place_id?: unknown;
  title?: unknown;
  name?: unknown;
  address?: unknown;
  phoneNumber?: unknown;
  phone?: unknown;
  website?: unknown;
  rating?: unknown;
  ratingCount?: unknown;
  reviews?: unknown;
  category?: unknown;
  type?: unknown;
}

interface RawSerperBlock {
  searchParameters?: {
    q?: unknown;
  };
  places?: unknown;
}

function asNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string' && typeof val !== 'number') return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function asFiniteNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(',', '.').replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function importSerperFiles(
  files: Array<{ originalname: string; buffer: Buffer }>
): ImportResult {
  const settings = getSettings();
  const result: ImportResult = {
    filesProcessed: 0,
    totalParsed: 0,
    imported: 0,
    duplicatesSkipped: 0,
    invalidSkipped: 0,
    byBucket: {
      target: 0,
      no_website: 0,
      filtered_big: 0,
      filtered_small: 0,
    },
    errors: [],
  };

  const parsedBlocks: RawSerperBlock[] = [];

  for (const file of files) {
    result.filesProcessed += 1;
    let parsed: unknown;
    try {
      const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
      parsed = JSON.parse(text);
    } catch (err) {
      result.errors.push(
        `${file.originalname}: ошибка разбора JSON (${err instanceof Error ? err.message : String(err)})`
      );
      continue;
    }

    if (Array.isArray(parsed)) {
      let blockFound = false;
      for (const item of parsed) {
        if (item && typeof item === 'object' && Array.isArray((item as RawSerperBlock).places)) {
          parsedBlocks.push(item as RawSerperBlock);
          blockFound = true;
        }
      }
      if (!blockFound && parsed.length > 0) {
        result.errors.push(`${file.originalname}: массив не содержит объектов с полем places[]`);
      }
    } else if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as RawSerperBlock).places)
    ) {
      parsedBlocks.push(parsed as RawSerperBlock);
    } else {
      result.errors.push(`${file.originalname}: не найден массив places[] (ожидается формат Serper.dev)`);
    }
  }

  const runImportTx = db.transaction(() => {
    for (const block of parsedBlocks) {
      const searchQuery = asNonEmptyString(block.searchParameters?.q);
      const places = Array.isArray(block.places) ? (block.places as RawSerperPlace[]) : [];

      for (const place of places) {
        result.totalParsed += 1;
        if (!place || typeof place !== 'object') {
          result.invalidSkipped += 1;
          continue;
        }

        const title = asNonEmptyString(place.title) ?? asNonEmptyString(place.name);
        if (!title) {
          result.invalidSkipped += 1;
          continue;
        }

        const cid =
          asNonEmptyString(place.cid) ??
          asNonEmptyString(place.placeId) ??
          asNonEmptyString(place.place_id);
        const address = asNonEmptyString(place.address);
        const phoneNumber =
          asNonEmptyString(place.phoneNumber) ?? asNonEmptyString(place.phone);
        const website = asNonEmptyString(place.website);
        const rating = Math.max(0, Math.min(5, asFiniteNumber(place.rating, 0)));
        const ratingCount = Math.max(
          0,
          Math.round(asFiniteNumber(place.ratingCount ?? place.reviews, 0))
        );
        const category = asNonEmptyString(place.category) ?? asNonEmptyString(place.type);

        const normalizedDomain = normalizeDomain(website);
        const normalizedPhone = normalizePhone(phoneNumber);

        const duplicateId = findDuplicateId({
          cid,
          normalizedDomain,
          normalizedPhone,
        });

        if (duplicateId !== null) {
          result.duplicatesSkipped += 1;
          continue;
        }

        const { bucket, isSocial } = classifyLead(rating, ratingCount, website, settings);
        const auditStatus = bucket === 'target' ? 'pending' : 'none';

        insertLead({
          cid,
          title,
          address,
          phoneNumber,
          normalizedPhone,
          website,
          normalizedDomain,
          isSocial,
          rating,
          ratingCount,
          category,
          searchQuery,
          bucket,
          auditStatus,
        });

        result.imported += 1;
        result.byBucket[bucket] += 1;
      }
    }
  });

  runImportTx();
  return result;
}
