import { Search, X } from 'lucide-react';
import {
  CRM_STATUS_LABELS,
  CRM_STATUS_ORDER,
  type CrmStatus,
  type DashboardCounts,
  type IssueFilterKey,
  type TabKey,
} from '../../shared/types';

interface TabsAndFiltersProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  counts: DashboardCounts;
  search: string;
  onSearchChange: (v: string) => void;
  selectedQuery: string;
  onQueryChange: (v: string) => void;
  queries: string[];
  selectedIssues: IssueFilterKey[];
  onToggleIssue: (issue: IssueFilterKey) => void;
  crmStatus: CrmStatus | '';
  onCrmStatusChange: (status: CrmStatus | '') => void;
  onResetFilters: () => void;
}

const ISSUE_CHIPS: Array<{ key: IssueFilterKey; label: string }> = [
  { key: 'mobile_broken', label: 'Кривая мобилка' },
  { key: 'ssl_or_down', label: 'Нет SSL / Упал' },
  { key: 'no_messengers', label: 'Нет WA/TG' },
  { key: 'slow', label: 'Медленный' },
];

export function TabsAndFilters({
  activeTab,
  onTabChange,
  counts,
  search,
  onSearchChange,
  selectedQuery,
  onQueryChange,
  queries,
  selectedIssues,
  onToggleIssue,
  crmStatus,
  onCrmStatusChange,
  onResetFilters,
}: TabsAndFiltersProps) {
  const tabs: Array<{ key: TabKey; label: string; count: number; hot?: boolean }> = [
    { key: 'hot', label: 'Горячие (Score ≥ 50)', count: counts.hot, hot: true },
    { key: 'target', label: 'Все с сайтом', count: counts.target },
    { key: 'no_website', label: 'Нет сайта (есть отзывы)', count: counts.noWebsite },
    { key: 'filtered', label: 'Отсеянные', count: counts.filtered },
  ];

  const hasActiveFilters =
    search.trim().length > 0 ||
    selectedQuery !== '' ||
    selectedIssues.length > 0 ||
    crmStatus !== '';

  return (
    <div className="shrink-0">
      {/* Tabs bar */}
      <div className="h-10 bg-[#111113] border-b border-[#27272A] px-4 flex items-center gap-6 overflow-x-auto">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              className={`relative h-full inline-flex items-center gap-2 text-[13px] whitespace-nowrap transition-colors ${
                active ? 'text-[#FAFAFA] font-medium' : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-[4px] border ${
                  tab.hot && tab.count > 0
                    ? 'bg-[#450A0A] border-[#7F1D1D] text-[#EF4444]'
                    : active
                    ? 'bg-[#18181B] border-[#3F3F46] text-[#FAFAFA]'
                    : 'bg-[#09090B] border-[#27272A] text-[#71717A]'
                }`}
              >
                {tab.count}
              </span>
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FAFAFA]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Single-line filter bar */}
      <div className="h-10 bg-[#09090B] border-b border-[#27272A] px-4 flex items-center gap-2 overflow-x-auto">
        <div className="relative flex items-center shrink-0">
          <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск: название, домен, телефон..."
            className="h-7 w-60 pl-8 pr-2.5 rounded-[4px] bg-[#111113] border border-[#27272A] text-[12px] text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none focus:border-[#71717A]"
          />
        </div>

        <select
          value={selectedQuery}
          onChange={(e) => onQueryChange(e.target.value)}
          className="h-7 max-w-[200px] px-2 rounded-[4px] bg-[#111113] border border-[#27272A] text-[12px] text-[#FAFAFA] focus:outline-none focus:border-[#71717A] shrink-0"
        >
          <option value="">Все запросы</option>
          {queries.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>

        <div className="h-4 w-px bg-[#27272A] shrink-0 mx-0.5" />

        <div className="flex items-center gap-1.5 shrink-0">
          {ISSUE_CHIPS.map((chip) => {
            const active = selectedIssues.includes(chip.key);
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => onToggleIssue(chip.key)}
                className={`h-7 px-2.5 rounded-[4px] border text-[12px] whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#27272A] border-[#71717A] text-[#FAFAFA] font-medium'
                    : 'bg-[#111113] border-[#27272A] text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="h-4 w-px bg-[#27272A] shrink-0 mx-0.5" />

        <select
          value={crmStatus}
          onChange={(e) => onCrmStatusChange(e.target.value as CrmStatus | '')}
          className="h-7 px-2 rounded-[4px] bg-[#111113] border border-[#27272A] text-[12px] text-[#FAFAFA] focus:outline-none focus:border-[#71717A] shrink-0"
        >
          <option value="">Все CRM-статусы</option>
          {CRM_STATUS_ORDER.map((st) => (
            <option key={st} value={st}>
              {CRM_STATUS_LABELS[st]}
            </option>
          ))}
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-[4px] text-[12px] text-[#A1A1AA] hover:text-[#FAFAFA] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Сбросить</span>
          </button>
        )}
      </div>
    </div>
  );
}
