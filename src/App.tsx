import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditProgress,
  CrmStatus,
  DashboardCounts,
  FilterSettings,
  ImportResult,
  IssueFilterKey,
  Lead,
  TabKey,
} from '../shared/types';
import {
  auditSingleLead,
  fetchLead,
  fetchLeads,
  getExportCsvUrl,
  importJsonFiles,
  saveAndRecalculate,
  startAudit,
  stopAudit,
  subscribeAuditStream,
  updateLead,
} from './api/client';
import { Header } from './components/Header';
import { ImportModal } from './components/ImportModal';
import { LeadDrawer } from './components/LeadDrawer';
import { LeadsTable } from './components/LeadsTable';
import { SettingsModal } from './components/SettingsModal';
import { TabsAndFilters } from './components/TabsAndFilters';

const EMPTY_COUNTS: DashboardCounts = {
  total: 0,
  inWork: 0,
  hot: 0,
  noWebsite: 0,
  target: 0,
  filtered: 0,
};

const DEFAULT_SETTINGS: FilterSettings = {
  minReviews: 15,
  maxReviews: 800,
  minRating: 4.0,
};

const EMPTY_PROGRESS: AuditProgress = {
  running: false,
  total: 0,
  completed: 0,
  failed: 0,
  activeCount: 0,
  currentDomains: [],
  lastFinishedAt: null,
};

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('target');
  const [search, setSearch] = useState('');
  const [selectedQuery, setSelectedQuery] = useState('');
  const [selectedIssues, setSelectedIssues] = useState<IssueFilterKey[]>([]);
  const [crmStatus, setCrmStatus] = useState<CrmStatus | ''>('');

  const [leads, setLeads] = useState<Lead[]>([]);
  const [counts, setCounts] = useState<DashboardCounts>(EMPTY_COUNTS);
  const [queries, setQueries] = useState<string[]>([]);
  const [pendingTargetCount, setPendingTargetCount] = useState(0);
  const [settings, setSettings] = useState<FilterSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [auditProgress, setAuditProgress] = useState<AuditProgress>(EMPTY_PROGRESS);

  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [globalDropActive, setGlobalDropActive] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);

  const prevRunningRef = useRef(false);
  const lastCompletedRef = useRef(-1);
  const selectedLeadIdRef = useRef<number | null>(null);
  selectedLeadIdRef.current = selectedLead?.id ?? null;

  const queryParams = useMemo(
    () => ({
      tab: activeTab,
      search,
      query: selectedQuery,
      crmStatus,
      issues: selectedIssues,
    }),
    [activeTab, search, selectedQuery, crmStatus, selectedIssues]
  );

  const loadData = useCallback(async () => {
    try {
      const data = await fetchLeads(queryParams);
      setLeads(data.leads);
      setCounts(data.counts);
      setQueries(data.queries);
      setPendingTargetCount(data.pendingTargetCount);
      setSettings(data.settings);

      if (selectedLeadIdRef.current !== null) {
        const fresh = data.leads.find((l) => l.id === selectedLeadIdRef.current);
        if (fresh) {
          setSelectedLead(fresh);
        } else {
          try {
            const single = await fetchLead(selectedLeadIdRef.current);
            setSelectedLead(single);
          } catch {
            // keep existing
          }
        }
      }
    } catch (err) {
      console.error('Failed to load leads:', err);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadData();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  // Initial tab check: if hot leads already exist on initial load, open Hot tab
  useEffect(() => {
    fetchLeads({ tab: 'hot' })
      .then((res) => {
        if (res.counts.hot > 0) {
          setActiveTab('hot');
        }
      })
      .catch(() => {});
  }, []);

  // Subscribe to SSE audit stream
  useEffect(() => {
    const unsubscribe = subscribeAuditStream((progress) => {
      setAuditProgress(progress);

      const wasRunning = prevRunningRef.current;
      const completedChanged = progress.completed !== lastCompletedRef.current;
      prevRunningRef.current = progress.running;
      lastCompletedRef.current = progress.completed;

      if (wasRunning && !progress.running && progress.completed > 0) {
        setActiveTab('hot');
        loadData();
      } else if (completedChanged || progress.running) {
        loadData();
      }
    });
    return unsubscribe;
  }, [loadData]);

  const handleUploadFiles = useCallback(
    async (files: File[]) => {
      setImportOpen(true);
      setImporting(true);
      setImportError(null);
      try {
        const res = await importJsonFiles(files);
        setImportResult(res);
        await loadData();
      } catch (err) {
        setImportError(err instanceof Error ? err.message : String(err));
      } finally {
        setImporting(false);
      }
    },
    [loadData]
  );

  // Global drag-and-drop for .json files
  useEffect(() => {
    let dragCounter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        dragCounter += 1;
        setGlobalDropActive(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
    };
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setGlobalDropActive(false);
    };
    const onDrop = (e: DragEvent) => {
      dragCounter = 0;
      setGlobalDropActive(false);
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      const jsonFiles = Array.from(e.dataTransfer.files).filter((f) =>
        f.name.toLowerCase().endsWith('.json')
      );
      if (jsonFiles.length > 0) {
        e.preventDefault();
        handleUploadFiles(jsonFiles);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleUploadFiles]);

  const handleToggleIssue = (issue: IssueFilterKey) => {
    setSelectedIssues((prev) =>
      prev.includes(issue) ? prev.filter((x) => x !== issue) : [...prev, issue]
    );
  };

  const handleUpdateCrm = async (
    id: number,
    patch: { crmStatus?: CrmStatus; notes?: string }
  ) => {
    const updated = await updateLead(id, patch);
    setLeads((prev) => prev.map((l) => (l.id === id ? updated : l)));
    if (selectedLead?.id === id) {
      setSelectedLead(updated);
    }
    if (patch.crmStatus !== undefined) {
      // Refresh inline counts ("В работе")
      loadData();
    }
  };

  const handleStartAudit = async () => {
    try {
      const res = await startAudit();
      setAuditProgress(res.progress);
    } catch (err) {
      console.error('Failed to start audit:', err);
    }
  };

  const handleStopAudit = async () => {
    try {
      const res = await stopAudit();
      setAuditProgress(res.progress);
      loadData();
    } catch (err) {
      console.error('Failed to stop audit:', err);
    }
  };

  const handleAuditSingleLead = async (id: number) => {
    try {
      const res = await auditSingleLead(id);
      setAuditProgress(res.progress);
      loadData();
    } catch (err) {
      console.error('Failed to audit lead:', err);
    }
  };

  const handleRecalculate = async (next: FilterSettings) => {
    await saveAndRecalculate(next);
    await loadData();
  };

  return (
    <div className="h-screen flex flex-col bg-[#09090B] text-[#FAFAFA] overflow-hidden">
      <Header
        counts={counts}
        pendingTargetCount={pendingTargetCount}
        auditProgress={auditProgress}
        onStartAudit={handleStartAudit}
        onStopAudit={handleStopAudit}
        onOpenImport={() => {
          setImportResult(null);
          setImportError(null);
          setImportOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        exportUrl={getExportCsvUrl(queryParams)}
      />

      <TabsAndFilters
        activeTab={activeTab}
        onTabChange={setActiveTab}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        selectedQuery={selectedQuery}
        onQueryChange={setSelectedQuery}
        queries={queries}
        selectedIssues={selectedIssues}
        onToggleIssue={handleToggleIssue}
        crmStatus={crmStatus}
        onCrmStatusChange={setCrmStatus}
        onResetFilters={() => {
          setSearch('');
          setSelectedQuery('');
          setSelectedIssues([]);
          setCrmStatus('');
        }}
      />

      <LeadsTable
        leads={leads}
        totalInDb={counts.total}
        activeTab={activeTab}
        selectedLeadId={selectedLead?.id ?? null}
        loading={loading}
        onSelectLead={(lead) => setSelectedLead(lead)}
        onChangeCrmStatus={(id, status) => handleUpdateCrm(id, { crmStatus: status })}
        onAuditSingleLead={handleAuditSingleLead}
        onOpenImport={() => {
          setImportResult(null);
          setImportError(null);
          setImportOpen(true);
        }}
      />

      <LeadDrawer
        lead={selectedLead}
        onClose={() => setSelectedLead(null)}
        onUpdateCrm={handleUpdateCrm}
        onReaudit={handleAuditSingleLead}
      />

      <ImportModal
        open={importOpen}
        importing={importing}
        result={importResult}
        error={importError}
        onClose={() => setImportOpen(false)}
        onUploadFiles={handleUploadFiles}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onRecalculate={handleRecalculate}
      />

      {globalDropActive && !importOpen && (
        <div className="fixed inset-0 z-40 bg-black/75 border-2 border-dashed border-[#FAFAFA] flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2.5 rounded-[4px] bg-[#111113] border border-[#27272A] text-[13px] font-medium text-[#FAFAFA]">
            Отпустите .json файлы Serper.dev для импорта
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
