import type {
  AuditProgress,
  CrmStatus,
  FilterSettings,
  ImportResult,
  IssueFilterKey,
  Lead,
  LeadsResponse,
  TabKey,
} from '../../shared/types';

export interface LeadsQueryParams {
  tab: TabKey;
  search?: string;
  query?: string;
  crmStatus?: CrmStatus | '';
  issues?: IssueFilterKey[];
  sortBy?: 'score' | 'rating' | 'reviews' | 'loadTime' | 'created';
  sortDir?: 'asc' | 'desc';
}

function buildQueryString(params: LeadsQueryParams): string {
  const sp = new URLSearchParams();
  sp.set('tab', params.tab);
  if (params.search?.trim()) sp.set('search', params.search.trim());
  if (params.query?.trim()) sp.set('query', params.query.trim());
  if (params.crmStatus) sp.set('crmStatus', params.crmStatus);
  if (params.issues && params.issues.length > 0) sp.set('issues', params.issues.join(','));
  if (params.sortBy) sp.set('sortBy', params.sortBy);
  if (params.sortDir) sp.set('sortDir', params.sortDir);
  return sp.toString();
}

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchLeads(params: LeadsQueryParams): Promise<LeadsResponse> {
  const qs = buildQueryString(params);
  const res = await fetch(`/api/leads?${qs}`);
  return parseJson<LeadsResponse>(res);
}

export async function fetchLead(id: number): Promise<Lead> {
  const res = await fetch(`/api/leads/${id}`);
  return parseJson<Lead>(res);
}

export async function updateLead(
  id: number,
  patch: { crmStatus?: CrmStatus; notes?: string }
): Promise<Lead> {
  const res = await fetch(`/api/leads/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJson<Lead>(res);
}

export async function importJsonFiles(files: File[]): Promise<ImportResult> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  const res = await fetch('/api/import', {
    method: 'POST',
    body: form,
  });
  return parseJson<ImportResult>(res);
}

export async function saveAndRecalculate(settings: FilterSettings): Promise<{
  settings: FilterSettings;
  pendingTargetCount: number;
}> {
  const res = await fetch('/api/leads/recalculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  return parseJson<{ settings: FilterSettings; pendingTargetCount: number }>(res);
}

export async function startAudit(): Promise<{ started: number; progress: AuditProgress }> {
  const res = await fetch('/api/audit/start', { method: 'POST' });
  return parseJson<{ started: number; progress: AuditProgress }>(res);
}

export async function stopAudit(): Promise<{ progress: AuditProgress }> {
  const res = await fetch('/api/audit/stop', { method: 'POST' });
  return parseJson<{ progress: AuditProgress }>(res);
}

export async function auditSingleLead(
  id: number
): Promise<{ queued: boolean; progress: AuditProgress }> {
  const res = await fetch(`/api/audit/lead/${id}`, { method: 'POST' });
  return parseJson<{ queued: boolean; progress: AuditProgress }>(res);
}

export function subscribeAuditStream(onProgress: (p: AuditProgress) => void): () => void {
  const es = new EventSource('/api/audit/stream');
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data) as AuditProgress;
      onProgress(data);
    } catch {
      // ignore malformed event
    }
  };
  return () => {
    es.close();
  };
}

export function getExportCsvUrl(params: LeadsQueryParams): string {
  return `/api/export.csv?${buildQueryString(params)}`;
}
