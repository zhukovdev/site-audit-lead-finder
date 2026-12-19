process.env.AUTOLEAD_DB_PATH = ':memory:';

import { describe, expect, it } from 'vitest';
import {
  classifyLead,
  importSerperFiles,
  isSocialOrAggregator,
  normalizeDomain,
  normalizePhone,
} from '../server/importer.ts';

describe('lead normalization, classification & deduplication', () => {
  const defaultSettings = {
    minReviews: 5,
    maxReviews: 300,
    minRating: 3.5,
  };

  it('normalizes Russian phones and strips social/aggregator domains', () => {
    expect(normalizePhone('8 (495) 123-45-67')).toBe('74951234567');
    expect(normalizePhone('999-111-22-33')).toBe('79991112233');
    expect(normalizePhone('123')).toBeNull();

    expect(isSocialOrAggregator('https://vk.com/autoservice')).toBe(true);
    expect(isSocialOrAggregator('https://sub.taplink.cc/page')).toBe(true);
    expect(normalizeDomain('https://vk.com/autoservice')).toBeNull();
    expect(normalizeDomain('https://www.Remont-Avto.ru/contacts')).toBe('remont-avto.ru');
  });

  it('classifies companies into target, no_website, filtered_big, and filtered_small buckets', () => {
    expect(classifyLead(4.5, 42, 'https://sto-master.ru', defaultSettings)).toEqual({
      bucket: 'target',
      isSocial: false,
    });

    expect(classifyLead(4.6, 25, 'https://vk.com/sto_master', defaultSettings)).toEqual({
      bucket: 'no_website',
      isSocial: true,
    });

    expect(classifyLead(4.8, 650, 'https://major-auto.ru', defaultSettings)).toEqual({
      bucket: 'filtered_big',
      isSocial: false,
    });

    expect(classifyLead(4.2, 2, 'https://new-shop.ru', defaultSettings)).toEqual({
      bucket: 'filtered_small',
      isSocial: false,
    });
  });

  it('imports JSON batches into SQLite and skips duplicates by CID, domain, or phone', () => {
    const batch = JSON.stringify({
      searchParameters: { q: 'автосервис москва' },
      places: [
        {
          cid: 'cid-100',
          title: 'АвтоТехЦентр Юг',
          phoneNumber: '8 (495) 777-88-99',
          website: 'https://autotech-south.ru',
          rating: 4.4,
          ratingCount: 38,
        },
        {
          cid: 'cid-101',
          title: 'АвтоТехЦентр Юг (дубль по домену)',
          phoneNumber: '+7 495 000-00-01',
          website: 'http://www.autotech-south.ru/services',
          rating: 4.4,
          ratingCount: 38,
        },
        {
          cid: 'cid-102',
          title: 'Мастерская без сайта',
          phoneNumber: '+7 495 222-33-44',
          website: '',
          rating: 4.7,
          ratingCount: 19,
        },
      ],
    });

    const res = importSerperFiles([
      { originalname: 'places.json', buffer: Buffer.from(batch, 'utf8') },
    ]);

    expect(res.filesProcessed).toBe(1);
    expect(res.totalParsed).toBe(3);
    expect(res.imported).toBe(2);
    expect(res.duplicatesSkipped).toBe(1);
    expect(res.byBucket.target).toBe(1);
    expect(res.byBucket.no_website).toBe(1);
  });
});
