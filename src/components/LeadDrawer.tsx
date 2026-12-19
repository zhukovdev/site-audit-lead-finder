import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MapPin,
  Phone,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  BUCKET_LABELS,
  CRM_STATUS_LABELS,
  CRM_STATUS_ORDER,
  type CrmStatus,
  type Lead,
} from '../../shared/types';

interface LeadDrawerProps {
  lead: Lead | null;
  onClose: () => void;
  onUpdateCrm: (id: number, patch: { crmStatus?: CrmStatus; notes?: string }) => Promise<void>;
  onReaudit: (id: number) => void;
}

interface AuditChecklistItem {
  id: string;
  severity: 'critical' | 'warning' | 'ok';
  points: number;
  title: string;
  detail: string;
}

function buildRussianChecklist(lead: Lead): AuditChecklistItem[] {
  const items: AuditChecklistItem[] = [];

  if (lead.siteDown || (lead.httpStatus !== null && lead.httpStatus >= 500)) {
    items.push({
      id: 'down',
      severity: 'critical',
      points: 40,
      title: 'Сайт не открывается или падает с ошибкой',
      detail: lead.auditError || (lead.httpStatus ? `HTTP ${lead.httpStatus}` : 'Таймаут / отказ соединения'),
    });
  } else if (lead.sslValid === false || lead.hasHttps === false) {
    items.push({
      id: 'ssl',
      severity: 'critical',
      points: 40,
      title:
        lead.hasHttps === false
          ? 'Сайт работает по HTTP без защищённого SSL'
          : 'Ошибка SSL-сертификата (браузер показывает предупреждение)',
      detail: lead.sslError || 'Клиент видит экран «Подключение не защищено» перед входом на сайт.',
    });
  } else {
    items.push({
      id: 'ssl_ok',
      severity: 'ok',
      points: 0,
      title: 'HTTPS и SSL-сертификат в норме',
      detail: lead.httpStatus ? `HTTP ${lead.httpStatus}` : 'Доступен по HTTPS',
    });
  }

  if (lead.hasViewport === false || lead.hasHorizontalOverflow === true) {
    const reasons: string[] = [];
    if (lead.hasViewport === false) reasons.push('нет тега <meta name="viewport">');
    if (lead.hasHorizontalOverflow === true) {
      reasons.push(
        `горизонтальная прокрутка (${lead.scrollWidth ?? '?'}px при экране ${lead.innerWidth ?? 390}px)`
      );
    }
    items.push({
      id: 'mobile',
      severity: 'critical',
      points: 30,
      title: 'Сломана мобильная вёрстка (390×844)',
      detail: reasons.join('; '),
    });
  } else if (lead.hasViewport === true && lead.hasHorizontalOverflow === false) {
    items.push({
      id: 'mobile_ok',
      severity: 'ok',
      points: 0,
      title: 'Мобильная версия без перекосов',
      detail: `Viewport задан, ширина ${lead.scrollWidth ?? 390}px / ${lead.innerWidth ?? 390}px`,
    });
  }

  if (lead.loadTimeMs !== null && lead.loadTimeMs > 3500) {
    items.push({
      id: 'slow',
      severity: 'warning',
      points: 15,
      title: 'Медленная загрузка на мобильном',
      detail: `${(lead.loadTimeMs / 1000).toFixed(2)} сек (${lead.loadTimeMs} мс при пороге 3.5 сек)`,
    });
  } else if (lead.loadTimeMs !== null) {
    items.push({
      id: 'fast_ok',
      severity: 'ok',
      points: 0,
      title: 'Скорость загрузки в норме',
      detail: `${(lead.loadTimeMs / 1000).toFixed(2)} сек (${lead.loadTimeMs} мс)`,
    });
  }

  if (lead.foundTelegram.length === 0 && lead.foundWhatsapp.length === 0) {
    items.push({
      id: 'messengers',
      severity: 'warning',
      points: 15,
      title: 'Нет кнопок/ссылок на WhatsApp и Telegram',
      detail: 'Клиент с телефона не может сразу написать в мессенджер для записи или расчёта цены.',
    });
  } else {
    items.push({
      id: 'messengers_ok',
      severity: 'ok',
      points: 0,
      title: 'Найдены мессенджеры на сайте',
      detail: [
        lead.foundTelegram.length > 0 ? `TG (${lead.foundTelegram.length})` : null,
        lead.foundWhatsapp.length > 0 ? `WA (${lead.foundWhatsapp.length})` : null,
      ]
        .filter(Boolean)
        .join(', '),
    });
  }

  if (!lead.hasForm && lead.detectedWidgets.length === 0) {
    items.push({
      id: 'form',
      severity: 'warning',
      points: 10,
      title: 'Нет формы заявки и виджетов онлайн-записи',
      detail: 'Не обнаружены <form>, YCLIENTS, Altegio, Bitrix24, amoCRM, JivoSite, Marquiz.',
    });
  } else {
    items.push({
      id: 'form_ok',
      severity: 'ok',
      points: 0,
      title: 'Есть точка захвата заявок',
      detail: [lead.hasForm ? 'HTML-форма' : null, ...lead.detectedWidgets]
        .filter(Boolean)
        .join(', '),
    });
  }

  if (lead.copyrightYear !== null && lead.copyrightYear < 2024) {
    items.push({
      id: 'copyright',
      severity: 'warning',
      points: 10,
      title: `Устаревший год копирайта в подвале (${lead.copyrightYear})`,
      detail: 'Создаёт впечатление заброшенного сайта.',
    });
  }

  return items;
}

export function LeadDrawer({ lead, onClose, onUpdateCrm, onReaudit }: LeadDrawerProps) {
  const [notes, setNotes] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastLeadIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!lead) return;
    if (lastLeadIdRef.current !== lead.id) {
      lastLeadIdRef.current = lead.id;
      setNotes(lead.notes || '');
      setSaveState('idle');
    }
  }, [lead]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  if (!lead) return null;

  const handleNotesChange = (val: string) => {
    setNotes(val);
    setSaveState('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const targetId = lead.id;
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        await onUpdateCrm(targetId, { notes: val });
        setSaveState('saved');
      } catch {
        setSaveState('idle');
      }
    }, 500);
  };

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedField(key);
    setTimeout(() => {
      setCopiedField((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  const hasAudit = lead.auditStatus === 'done' || lead.auditStatus === 'error';
  const checklist = hasAudit ? buildRussianChecklist(lead) : [];
  const screenshotUrl = lead.screenshotPath
    ? `/${lead.screenshotPath}?t=${encodeURIComponent(lead.auditedAt || '')}`
    : null;
  const websiteHref = lead.website
    ? /^https?:\/\//i.test(lead.website)
      ? lead.website
      : `https://${lead.website}`
    : null;

  return (
    <aside className="fixed top-0 right-0 bottom-0 w-full sm:w-[480px] z-30 bg-[#111113] border-l border-[#27272A] flex flex-col">
      {/* Drawer Header */}
      <div className="h-12 shrink-0 px-4 border-b border-[#27272A] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {hasAudit && (
            <span
              className={`font-mono tabular-nums text-[12px] font-medium px-2 py-0.5 rounded-[4px] border shrink-0 ${
                lead.leadScore >= 50
                  ? 'bg-[#450A0A] border-[#7F1D1D] text-[#EF4444]'
                  : lead.leadScore >= 25
                  ? 'bg-[#18181B] border-[#3F3F46] text-[#F59E0B]'
                  : 'bg-[#18181B] border-[#27272A] text-[#10B981]'
              }`}
            >
              Score {lead.leadScore}
            </span>
          )}
          <h2 className="text-[14px] font-semibold text-[#FAFAFA] truncate">{lead.title}</h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center justify-center w-7 h-7 rounded-[4px] text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#18181B] shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Top meta & actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#27272A]">
          <div className="text-[12px] text-[#A1A1AA] flex items-center gap-2 flex-wrap">
            <span>{lead.category || 'Автосервис'}</span>
            <span className="text-[#71717A]">·</span>
            <span className="text-[#71717A]">{BUCKET_LABELS[lead.bucket]}</span>
            <span className="text-[#71717A]">·</span>
            <span className="font-mono tabular-nums text-[#FAFAFA]">
              {lead.rating > 0 ? lead.rating.toFixed(1) : '—'} ({lead.ratingCount})
            </span>
          </div>

          <div className="flex items-center gap-2">
            {websiteHref && (
              <a
                href={websiteHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[12px] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <span>Сайт</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {lead.website && (
              <button
                type="button"
                disabled={lead.auditStatus === 'running'}
                onClick={() => onReaudit(lead.id)}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] bg-[#FAFAFA] text-[#09090B] text-[12px] font-medium hover:bg-[#E4E4E7] disabled:bg-[#18181B] disabled:text-[#71717A] disabled:border disabled:border-[#27272A]"
              >
                <RefreshCw
                  className={`w-3 h-3 ${lead.auditStatus === 'running' ? 'animate-spin' : ''}`}
                />
                <span>
                  {lead.auditStatus === 'running' ? 'Проверяется...' : 'Перепроверить сайт'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Error diagnostic block if site down or SSL invalid */}
        {(lead.siteDown || lead.sslError || lead.auditError) && (
          <div className="p-3 rounded-[4px] bg-[#450A0A] border border-[#7F1D1D] space-y-1">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#EF4444]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {lead.siteDown
                  ? 'Сайт недоступен при проверке'
                  : 'Обнаружена ошибка безопасности / подключения'}
              </span>
            </div>
            <p className="font-mono text-[11px] text-[#FCA5A5] break-all">
              {lead.auditError || lead.sslError || `HTTP ${lead.httpStatus}`}
            </p>
          </div>
        )}

        {/* Mobile Screenshot 390x844 */}
        {screenshotUrl && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#71717A]">
              <span>Мобильный первый экран (390×844)</span>
              <a
                href={screenshotUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[#A1A1AA] hover:text-[#FAFAFA] normal-case"
              >
                Открыть оригинал
              </a>
            </div>
            <a
              href={screenshotUrl}
              target="_blank"
              rel="noreferrer"
              className="block max-w-[390px] mx-auto border border-[#27272A] rounded-[4px] overflow-hidden bg-[#09090B]"
            >
              <img
                src={screenshotUrl}
                alt={`Мобильный скриншот ${lead.title}`}
                className="w-full h-auto block"
              />
            </a>
          </div>
        )}

        {/* Russian Checklist */}
        {hasAudit && (
          <div className="space-y-2">
            <h3 className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Разбор проблем (для звонка владельцу)
            </h3>
            <div className="border border-[#27272A] rounded-[4px] divide-y divide-[#27272A] bg-[#09090B]">
              {checklist.map((item) => (
                <div key={item.id} className="p-2.5 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    {item.severity === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] mt-0.5 shrink-0" />
                    ) : (
                      <AlertTriangle
                        className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                          item.severity === 'critical' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                        }`}
                      />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`text-[12px] font-medium ${
                          item.severity === 'critical'
                            ? 'text-[#FAFAFA]'
                            : item.severity === 'warning'
                            ? 'text-[#FAFAFA]'
                            : 'text-[#A1A1AA]'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#71717A] mt-0.5 break-words">{item.detail}</p>
                    </div>
                  </div>
                  {item.points > 0 && (
                    <span className="font-mono tabular-nums text-[11px] text-[#EF4444] shrink-0">
                      +{item.points}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Technical specs table */}
        {hasAudit && (
          <div className="space-y-2">
            <h3 className="text-[11px] uppercase tracking-wider text-[#71717A]">
              Технические параметры
            </h3>
            <div className="grid grid-cols-2 border border-[#27272A] rounded-[4px] bg-[#09090B] text-[12px]">
              <div className="p-2 border-b border-r border-[#27272A]">
                <div className="text-[11px] text-[#71717A]">HTTP / Скорость</div>
                <div className="font-mono tabular-nums text-[#FAFAFA] mt-0.5">
                  {lead.httpStatus ?? '—'} ·{' '}
                  {lead.loadTimeMs !== null ? `${lead.loadTimeMs} мс` : '—'}
                </div>
              </div>
              <div className="p-2 border-b border-[#27272A]">
                <div className="text-[11px] text-[#71717A]">Платформа / CMS</div>
                <div className="font-mono text-[#FAFAFA] mt-0.5 truncate">
                  {lead.cms || '—'}
                </div>
              </div>
              <div className="p-2 border-b border-r border-[#27272A]">
                <div className="text-[11px] text-[#71717A]">HTTPS / SSL</div>
                <div className="font-mono text-[#FAFAFA] mt-0.5">
                  {lead.hasHttps === null ? '—' : lead.hasHttps ? 'HTTPS' : 'HTTP'} ·{' '}
                  {lead.sslValid === null ? '—' : lead.sslValid ? 'OK' : lead.sslError || 'ERR'}
                </div>
              </div>
              <div className="p-2 border-b border-[#27272A]">
                <div className="text-[11px] text-[#71717A]">Копирайт в футере</div>
                <div className="font-mono tabular-nums text-[#FAFAFA] mt-0.5">
                  {lead.copyrightYear ?? 'Не найден'}
                </div>
              </div>
              <div className="p-2 col-span-2">
                <div className="text-[11px] text-[#71717A]">Финальный URL</div>
                <div className="font-mono text-[11px] text-[#A1A1AA] mt-0.5 break-all">
                  {lead.finalUrl || lead.website || '—'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Contacts */}
        <div className="space-y-2">
          <h3 className="text-[11px] uppercase tracking-wider text-[#71717A]">
            Контакты и карточка
          </h3>
          <div className="border border-[#27272A] rounded-[4px] bg-[#09090B] p-3 space-y-2.5 text-[12px]">
            {lead.phoneNumber && (
              <div className="flex items-center justify-between gap-2">
                <a
                  href={`tel:${lead.phoneNumber.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-2 font-mono tabular-nums text-[#FAFAFA] hover:underline"
                >
                  <Phone className="w-3.5 h-3.5 text-[#71717A]" />
                  <span>{lead.phoneNumber}</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleCopy('phone', lead.phoneNumber!)}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-[4px] bg-[#111113] border border-[#27272A] text-[11px] text-[#A1A1AA] hover:text-[#FAFAFA]"
                >
                  {copiedField === 'phone' ? (
                    <Check className="w-3 h-3 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedField === 'phone' ? 'Скопировано' : 'Копировать'}</span>
                </button>
              </div>
            )}

            {lead.address && (
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 text-[#A1A1AA] min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-[#71717A] mt-0.5 shrink-0" />
                  <span className="break-words">{lead.address}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('address', lead.address!)}
                  className="inline-flex items-center justify-center w-6 h-6 rounded-[4px] bg-[#111113] border border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] shrink-0"
                  title="Копировать адрес"
                >
                  {copiedField === 'address' ? (
                    <Check className="w-3 h-3 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            )}

            {lead.foundPhones.length > 0 && (
              <div className="pt-1.5 border-t border-[#27272A]">
                <span className="text-[11px] text-[#71717A]">Телефоны на сайте: </span>
                <span className="font-mono text-[11px] text-[#FAFAFA]">
                  {lead.foundPhones.join(', ')}
                </span>
              </div>
            )}

            {(lead.foundTelegram.length > 0 ||
              lead.foundWhatsapp.length > 0 ||
              lead.foundEmails.length > 0) && (
              <div className="pt-1.5 border-t border-[#27272A] flex flex-wrap gap-2">
                {lead.foundTelegram.map((tg) => (
                  <a
                    key={tg}
                    href={tg}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-0.5 rounded-[4px] bg-[#111113] border border-[#27272A] font-mono text-[11px] text-[#FAFAFA] hover:border-[#3F3F46]"
                  >
                    TG: {tg.replace(/^https?:\/\//i, '')}
                  </a>
                ))}
                {lead.foundWhatsapp.map((wa) => (
                  <a
                    key={wa}
                    href={wa}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-0.5 rounded-[4px] bg-[#111113] border border-[#27272A] font-mono text-[11px] text-[#FAFAFA] hover:border-[#3F3F46]"
                  >
                    WA
                  </a>
                ))}
                {lead.foundEmails.map((em) => (
                  <a
                    key={em}
                    href={`mailto:${em}`}
                    className="px-2 py-0.5 rounded-[4px] bg-[#111113] border border-[#27272A] font-mono text-[11px] text-[#A1A1AA] hover:text-[#FAFAFA]"
                  >
                    {em}
                  </a>
                ))}
              </div>
            )}

            {lead.searchQuery && (
              <div className="pt-1.5 border-t border-[#27272A] text-[11px] text-[#71717A]">
                Запрос Serper: <span className="text-[#A1A1AA]">{lead.searchQuery}</span>
              </div>
            )}
          </div>
        </div>

        {/* CRM status & notes */}
        <div className="space-y-2 pb-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] uppercase tracking-wider text-[#71717A]">Мини-CRM</h3>
            <span className="text-[11px] font-mono text-[#71717A]">
              {saveState === 'saving'
                ? 'Сохранение...'
                : saveState === 'saved'
                ? 'Сохранено'
                : ''}
            </span>
          </div>

          <select
            value={lead.crmStatus}
            onChange={(e) => onUpdateCrm(lead.id, { crmStatus: e.target.value as CrmStatus })}
            className="w-full h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[13px] text-[#FAFAFA] focus:outline-none focus:border-[#71717A]"
          >
            {CRM_STATUS_ORDER.map((st) => (
              <option key={st} value={st}>
                {CRM_STATUS_LABELS[st]}
              </option>
            ))}
          </select>

          <textarea
            rows={4}
            value={notes}
            onChange={(e) => handleNotesChange(e.target.value)}
            placeholder="Заметка по звонку, ЛПР, договорённости..."
            className="w-full p-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[13px] text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none focus:border-[#71717A] resize-y"
          />
        </div>
      </div>
    </aside>
  );
}
