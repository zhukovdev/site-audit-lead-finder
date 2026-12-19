import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  Play,
  Send,
  Upload,
} from 'lucide-react';
import {
  BUCKET_LABELS,
  CRM_STATUS_LABELS,
  CRM_STATUS_ORDER,
  ISSUE_TAG_LABELS,
  type CrmStatus,
  type IssueTag,
  type Lead,
  type TabKey,
} from '../../shared/types';

interface LeadsTableProps {
  leads: Lead[];
  totalInDb: number;
  activeTab: TabKey;
  selectedLeadId: number | null;
  loading: boolean;
  onSelectLead: (lead: Lead) => void;
  onChangeCrmStatus: (id: number, status: CrmStatus) => void;
  onAuditSingleLead: (id: number) => void;
  onOpenImport: () => void;
}

function getScoreDotColor(score: number): string {
  if (score >= 50) return 'bg-[#EF4444]';
  if (score >= 25) return 'bg-[#F59E0B]';
  return 'bg-[#10B981]';
}

function getIssueBadgeClass(tag: IssueTag): string {
  if (tag === 'SITE_DOWN' || tag === 'NO_SSL' || tag === 'MOBILE_BROKEN') {
    return 'bg-[#450A0A] border-[#7F1D1D] text-[#EF4444]';
  }
  if (tag === 'SLOW') {
    return 'bg-[#18181B] border-[#3F3F46] text-[#F59E0B]';
  }
  return 'bg-[#18181B] border-[#27272A] text-[#A1A1AA]';
}

function formatSpeedOrSsl(lead: Lead): { text: string; className: string } {
  if (lead.auditStatus === 'pending' || lead.auditStatus === 'none') {
    return { text: '—', className: 'text-[#71717A]' };
  }
  if (lead.auditStatus === 'running') {
    return { text: '...', className: 'text-[#A1A1AA]' };
  }
  if (lead.sslError) {
    return { text: 'ERR_SSL', className: 'text-[#EF4444]' };
  }
  if (lead.siteDown) {
    if (lead.httpStatus && lead.httpStatus >= 500) {
      return { text: `HTTP ${lead.httpStatus}`, className: 'text-[#EF4444]' };
    }
    if (lead.auditError?.includes('TIMEOUT')) {
      return { text: 'TIMEOUT', className: 'text-[#EF4444]' };
    }
    return { text: 'DOWN', className: 'text-[#EF4444]' };
  }
  if (lead.hasHttps === false) {
    const timePart =
      lead.loadTimeMs !== null ? ` ${(lead.loadTimeMs / 1000).toFixed(1)}s` : '';
    return { text: `HTTP${timePart}`, className: 'text-[#EF4444]' };
  }
  if (lead.loadTimeMs !== null) {
    const sec = (lead.loadTimeMs / 1000).toFixed(1);
    const color =
      lead.loadTimeMs > 3500 ? 'text-[#F59E0B]' : 'text-[#10B981]';
    return { text: `${sec}s`, className: color };
  }
  return { text: '—', className: 'text-[#71717A]' };
}

function normalizeUrlHref(raw: string): string {
  const t = raw.trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

export function LeadsTable({
  leads,
  totalInDb,
  activeTab,
  selectedLeadId,
  loading,
  onSelectLead,
  onChangeCrmStatus,
  onAuditSingleLead,
  onOpenImport,
}: LeadsTableProps) {
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const handleCopyPhone = (e: React.MouseEvent, leadId: number, phone: string) => {
    e.stopPropagation();
    navigator.clipboard.writeText(phone).catch(() => {});
    setCopiedId(leadId);
    setTimeout(() => {
      setCopiedId((prev) => (prev === leadId ? null : prev));
    }, 1500);
  };

  if (!loading && totalInDb === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#09090B]">
        <div className="w-full max-w-md border border-dashed border-[#27272A] bg-[#111113] rounded-[6px] p-6 text-center">
          <p className="text-[13px] font-medium text-[#FAFAFA]">База лидов пуста</p>
          <p className="mt-1.5 text-[12px] text-[#71717A]">
            Перетащите сюда один или несколько .json файлов из Serper.dev (Google Maps) или
            выберите их вручную.
          </p>
          <button
            type="button"
            onClick={onOpenImport}
            className="mt-4 inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] bg-[#FAFAFA] text-[#09090B] text-[12px] font-medium hover:bg-[#E4E4E7]"
          >
            <Upload className="w-3.5 h-3.5" />
            Загрузить JSON
          </button>
        </div>
      </div>
    );
  }

  if (!loading && leads.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#09090B]">
        <p className="text-[13px] text-[#71717A]">
          По выбранной вкладке и фильтрам записей нет
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto bg-[#09090B]">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead className="sticky top-0 z-10 bg-[#111113] border-b border-[#27272A] text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
          <tr>
            <th className="py-2 pl-4 pr-2 w-[56px]">Превью</th>
            <th className="py-2 px-2">Компания</th>
            <th className="py-2 px-2 w-[108px]">Карты</th>
            <th className="py-2 px-2 w-[270px]">Score</th>
            <th className="py-2 px-2 w-[106px]">Скорость / SSL</th>
            <th className="py-2 px-2 w-[210px]">Контакты</th>
            <th className="py-2 pl-2 pr-4 w-[168px]">CRM</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#27272A]">
          {leads.map((lead) => {
            const selected = lead.id === selectedLeadId;
            const speed = formatSpeedOrSsl(lead);
            const displayDomain =
              lead.normalizedDomain ||
              (lead.website ? lead.website.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] : null);
            const primaryPhone = lead.phoneNumber || lead.foundPhones[0] || null;
            const tgLink = lead.foundTelegram[0] || null;
            const waLink = lead.foundWhatsapp[0] || null;
            const canManualAudit = Boolean(lead.website && lead.website.trim());

            return (
              <tr
                key={lead.id}
                onClick={() => onSelectLead(lead)}
                className={`h-[46px] cursor-pointer transition-colors ${
                  selected ? 'bg-[#18181B]' : 'bg-[#111113] hover:bg-[#18181B]'
                }`}
              >
                {/* Screenshot preview 36x64 */}
                <td className="py-1 pl-4 pr-2 align-middle">
                  {lead.bucket === 'no_website' ? (
                    <span className="inline-flex w-[36px] justify-center font-mono text-[#71717A]">
                      —
                    </span>
                  ) : lead.screenshotPath ? (
                    <img
                      src={`/${lead.screenshotPath}?t=${encodeURIComponent(lead.auditedAt || '')}`}
                      alt={lead.title}
                      loading="lazy"
                      className="w-[36px] h-[64px] object-cover object-top rounded-[4px] border border-[#27272A] bg-[#09090B] block"
                    />
                  ) : lead.siteDown ? (
                    <div className="w-[36px] h-[44px] rounded-[4px] bg-[#450A0A] border border-[#7F1D1D] flex items-center justify-center font-mono text-[10px] text-[#EF4444]">
                      ERR
                    </div>
                  ) : (
                    <span className="inline-flex w-[36px] justify-center font-mono text-[#71717A]">
                      —
                    </span>
                  )}
                </td>

                {/* Company */}
                <td className="py-1.5 px-2 align-middle max-w-[300px]">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[#FAFAFA] font-medium truncate leading-tight">
                      {lead.title}
                    </span>
                    <div className="flex items-center gap-2 mt-0.5 min-w-0 text-[11px] leading-tight">
                      {lead.website ? (
                        <a
                          href={normalizeUrlHref(lead.website)}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-[#FAFAFA] truncate max-w-[180px]"
                        >
                          <span className="truncate">{displayDomain}</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-[#71717A]">Нет сайта</span>
                      )}
                      {lead.searchQuery && (
                        <span className="text-[#71717A] truncate">· {lead.searchQuery}</span>
                      )}
                      {activeTab === 'filtered' && (
                        <span className="text-[#71717A] shrink-0">
                          · {BUCKET_LABELS[lead.bucket]}
                        </span>
                      )}
                    </div>
                  </div>
                </td>

                {/* Maps rating · reviews */}
                <td className="py-1.5 px-2 align-middle font-mono tabular-nums text-[12px] text-[#A1A1AA] whitespace-nowrap">
                  <span className="text-[#FAFAFA]">
                    {lead.rating > 0 ? lead.rating.toFixed(1) : '—'}
                  </span>
                  <span className="text-[#71717A] mx-1">·</span>
                  <span>{lead.ratingCount}</span>
                </td>

                {/* Score & Issue Badges */}
                <td className="py-1.5 px-2 align-middle">
                  {lead.auditStatus === 'done' || lead.auditStatus === 'error' ? (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[12px] font-medium text-[#FAFAFA] shrink-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${getScoreDotColor(lead.leadScore)}`}
                        />
                        {lead.leadScore}
                      </span>
                      <div className="flex items-center gap-1 flex-wrap">
                        {lead.issueTags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className={`px-1.5 py-0.5 rounded-[4px] border text-[10px] leading-none whitespace-nowrap ${getIssueBadgeClass(
                              tag
                            )}`}
                          >
                            {ISSUE_TAG_LABELS[tag]}
                          </span>
                        ))}
                        {lead.issueTags.length > 3 && (
                          <span className="font-mono text-[10px] text-[#71717A]">
                            +{lead.issueTags.length - 3}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : lead.auditStatus === 'running' ? (
                    <span className="text-[11px] font-mono text-[#A1A1AA]">Аудит...</span>
                  ) : lead.auditStatus === 'pending' ? (
                    <span className="text-[11px] font-mono text-[#71717A]">В очереди</span>
                  ) : (
                    <span className="text-[12px] font-mono text-[#71717A]">—</span>
                  )}
                </td>

                {/* Speed / SSL */}
                <td
                  className={`py-1.5 px-2 align-middle font-mono tabular-nums text-[12px] whitespace-nowrap ${speed.className}`}
                >
                  {speed.text}
                </td>

                {/* Contacts */}
                <td className="py-1.5 px-2 align-middle">
                  <div className="flex items-center gap-1.5">
                    {primaryPhone ? (
                      <button
                        type="button"
                        onClick={(e) => handleCopyPhone(e, lead.id, primaryPhone)}
                        title="Скопировать телефон"
                        className="inline-flex items-center gap-1.5 h-6 px-2 rounded-[4px] bg-[#09090B] border border-[#27272A] hover:border-[#3F3F46] font-mono tabular-nums text-[11px] text-[#FAFAFA] whitespace-nowrap"
                      >
                        {copiedId === lead.id ? (
                          <Check className="w-3 h-3 text-[#10B981]" />
                        ) : (
                          <Copy className="w-3 h-3 text-[#71717A]" />
                        )}
                        <span>{primaryPhone}</span>
                      </button>
                    ) : (
                      <span className="font-mono text-[11px] text-[#71717A]">—</span>
                    )}

                    {tgLink && (
                      <a
                        href={tgLink}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`Telegram: ${tgLink}`}
                        className="inline-flex items-center justify-center w-6 h-6 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]"
                      >
                        <Send className="w-3 h-3" />
                      </a>
                    )}

                    {waLink && (
                      <a
                        href={waLink}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`WhatsApp: ${waLink}`}
                        className="inline-flex items-center justify-center w-6 h-6 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]"
                      >
                        <MessageCircle className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </td>

                {/* CRM Status + manual audit trigger */}
                <td className="py-1.5 pl-2 pr-4 align-middle">
                  <div className="flex items-center gap-1.5">
                    <select
                      value={lead.crmStatus}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.stopPropagation();
                        onChangeCrmStatus(lead.id, e.target.value as CrmStatus);
                      }}
                      className="h-7 flex-1 min-w-0 px-1.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[12px] text-[#FAFAFA] focus:outline-none focus:border-[#71717A]"
                    >
                      {CRM_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {CRM_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>

                    {canManualAudit && lead.bucket !== 'target' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAuditSingleLead(lead.id);
                        }}
                        title="Отправить на аудит"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46] shrink-0"
                      >
                        <Play className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
