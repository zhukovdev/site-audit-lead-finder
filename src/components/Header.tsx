import { Download, Play, SlidersHorizontal, Square, Upload } from 'lucide-react';
import type { AuditProgress, DashboardCounts } from '../../shared/types';

interface HeaderProps {
  counts: DashboardCounts;
  pendingTargetCount: number;
  auditProgress: AuditProgress;
  onStartAudit: () => void;
  onStopAudit: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
  exportUrl: string;
}

export function Header({
  counts,
  pendingTargetCount,
  auditProgress,
  onStartAudit,
  onStopAudit,
  onOpenImport,
  onOpenSettings,
  exportUrl,
}: HeaderProps) {
  const pct =
    auditProgress.total > 0
      ? Math.min(100, Math.round((auditProgress.completed / auditProgress.total) * 100))
      : 0;

  return (
    <header className="h-12 shrink-0 bg-[#111113] border-b border-[#27272A] px-4 flex items-center justify-between gap-4">
      <div className="flex items-center gap-4 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-block w-2 h-2 rounded-[2px] bg-[#FAFAFA]" />
          <span className="text-[14px] font-semibold tracking-tight text-[#FAFAFA]">
            AutoLead Auditor
          </span>
        </div>

        <div className="h-4 w-px bg-[#27272A] shrink-0" />

        <div className="hidden md:flex items-center gap-4 text-[12px] text-[#A1A1AA] truncate">
          <span className="flex items-center gap-1.5">
            <span className="text-[#71717A]">Всего</span>
            <span className="font-mono tabular-nums text-[#FAFAFA]">{counts.total}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[#71717A]">В работе</span>
            <span className="font-mono tabular-nums text-[#FAFAFA]">{counts.inWork}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[#71717A]">Горячие</span>
            <span
              className={`font-mono tabular-nums ${
                counts.hot > 0 ? 'text-[#EF4444]' : 'text-[#FAFAFA]'
              }`}
            >
              {counts.hot}
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-[#71717A]">Без сайта</span>
            <span className="font-mono tabular-nums text-[#FAFAFA]">{counts.noWebsite}</span>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {auditProgress.running ? (
          <div className="flex items-center gap-2 bg-[#09090B] border border-[#27272A] rounded-[4px] px-2.5 h-8">
            <div className="flex flex-col justify-center gap-1 w-32">
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums leading-none">
                <span className="text-[#A1A1AA] truncate max-w-[82px]">
                  {auditProgress.currentDomains[0] || 'Аудит...'}
                </span>
                <span className="text-[#FAFAFA]">
                  {auditProgress.completed}/{auditProgress.total}
                </span>
              </div>
              <div className="w-full h-[3px] bg-[#27272A] rounded-[2px] overflow-hidden">
                <div
                  className="h-full bg-[#FAFAFA] transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={onStopAudit}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-[4px] bg-[#450A0A] border border-[#7F1D1D] text-[#EF4444] text-[12px] font-medium hover:bg-[#5c1010]"
            >
              <Square className="w-3 h-3 fill-current" />
              Стоп
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={pendingTargetCount === 0}
            onClick={onStartAudit}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] bg-[#FAFAFA] text-[#09090B] text-[12px] font-medium hover:bg-[#E4E4E7] disabled:bg-[#18181B] disabled:text-[#71717A] disabled:border disabled:border-[#27272A] disabled:cursor-not-allowed"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>
              Запустить аудит новых (
              <span className="font-mono tabular-nums">{pendingTargetCount}</span>)
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          title="Пороги отсева"
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] text-[12px] hover:text-[#FAFAFA] hover:border-[#3F3F46]"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Пороги</span>
        </button>

        <a
          href={exportUrl}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[4px] bg-[#09090B] border border-[#27272A] text-[#A1A1AA] text-[12px] hover:text-[#FAFAFA] hover:border-[#3F3F46]"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Экспорт CSV</span>
        </a>

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] bg-[#FAFAFA] text-[#09090B] text-[12px] font-medium hover:bg-[#E4E4E7]"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Загрузить JSON</span>
        </button>
      </div>
    </header>
  );
}
