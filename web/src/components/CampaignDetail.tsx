import React, { useEffect, useState } from 'react';
import { api } from '../api';
import {
  companyFitState,
  Detail,
  fmt,
  ImportErrorRow,
  Lead,
  stageLabel,
  stageProgress,
  titleFitState,
} from '../types';
import { FileDropZone } from './CreateCampaign';
import { LeadInspectorModal } from './LeadInspectorModal';

type Props = {
  detail: Detail;
  busy: boolean;
  initialTab?: 'Overview' | 'Prompts' | 'Files' | 'Leads';
  onBack: () => void;
  onAction: (fn: () => Promise<unknown>, success: string) => Promise<void>;
  onExport: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onProviderSettings: () => void;
};

const STEPS = ['Import', 'Clean', 'Company Fit', 'Title Fit', 'Finalize'] as const;

function stepState(detail: Detail, idx: number): 'done' | 'active' | 'pending' {
  const s = detail.stage === 'paused' || detail.stage === 'failed' ? detail.resume_stage : detail.stage;
  if (s === 'complete') return 'done';
  if (s === 'draft') return idx === 0 ? 'active' : 'pending';
  if (s === 'ready') return idx <= 1 ? 'done' : 'pending';
  const activeIdx = s === 'company' ? 2 : s === 'title' ? 3 : s === 'post' ? 4 : 0;
  if (idx < activeIdx) return 'done';
  if (idx === activeIdx) return 'active';
  return 'pending';
}

function pageNumbers(current: number, total: number): Array<number | '...'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | '...'> = [1];
  if (current > 3) pages.push('...');
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
    pages.push(p);
  }
  if (current < total - 2) pages.push('...');
  pages.push(total);
  return pages;
}

export function CampaignDetail({
  detail,
  busy,
  initialTab = 'Overview',
  onBack,
  onAction,
  onExport,
  onRefresh,
  onProviderSettings,
}: Props) {
  const [tab, setTab] = useState<'Overview' | 'Prompts' | 'Files' | 'Leads'>(initialTab);
  const [companyPrompt, setCompanyPrompt] = useState(detail.company_prompt || '');
  const [titlePrompt, setTitlePrompt] = useState(detail.title_prompt || '');
  const [copiedWhich, setCopiedWhich] = useState<'company' | 'title' | null>(null);
  const [showIcpPreview, setShowIcpPreview] = useState(false);

  const [statusFilter, setStatusFilter] = useState('all');
  const [companyFitFilter, setCompanyFitFilter] = useState('all');
  const [titleFitFilter, setTitleFitFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [leads, setLeads] = useState<{ rows: Lead[]; total: number; pages: number }>({
    rows: [],
    total: 0,
    pages: 0,
  });
  const [inspectLead, setInspectLead] = useState<Lead | null>(null);
  const [importErrors, setImportErrors] = useState<ImportErrorRow[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [leadsError, setLeadsError] = useState('');
  const [filesError, setFilesError] = useState('');
  const [reloadResults, setReloadResults] = useState(0);

  const [replaceCsv, setReplaceCsv] = useState<File | null>(null);
  const [replaceIcp, setReplaceIcp] = useState<File | null>(null);

  useEffect(() => {
    setCompanyPrompt(detail.company_prompt || '');
    setTitlePrompt(detail.title_prompt || '');
  }, [detail.id, detail.company_prompt, detail.title_prompt]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (tab !== 'Leads') return;
    const controller = new AbortController();
    setLeadsLoading(true);
    setLeadsError('');
    const params = new URLSearchParams({
      status: statusFilter,
      companyFit: companyFitFilter,
      titleFit: titleFitFilter,
      q: debouncedQuery,
      page: String(page),
    });
    api<{ rows: Lead[]; total: number; pages: number }>(`/campaigns/${detail.id}/leads?${params}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setLeads(result); })
      .catch(error => { if (!controller.signal.aborted) setLeadsError((error as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setLeadsLoading(false); });
    return () => controller.abort();
  }, [
    detail.id,
    detail.updated_at,
    detail.summary.qualified,
    tab,
    statusFilter,
    companyFitFilter,
    titleFitFilter,
    debouncedQuery,
    page,
    reloadResults,
  ]);

  useEffect(() => {
    if (tab !== 'Files') return;
    const controller = new AbortController();
    setFilesError('');
    api<ImportErrorRow[]>(`/campaigns/${detail.id}/errors`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setImportErrors(result); })
      .catch(error => { if (!controller.signal.aborted) setFilesError((error as Error).message); });
    return () => controller.abort();
  }, [detail.id, detail.updated_at, tab, reloadResults]);

  const promptsDirty =
    companyPrompt !== (detail.company_prompt || '') ||
    titlePrompt !== (detail.title_prompt || '');

  const isRunning = ['company', 'title', 'post'].includes(detail.stage);
  const pct = stageProgress(detail);
  const s = detail.summary;
  const companiesScored = s.companiesScored;
  const titlesScored = s.titlesScored;

  async function copyPrompt(which: 'company' | 'title', text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWhich(which);
      setTimeout(() => setCopiedWhich(null), 1600);
    } catch {
      // clipboard permission unavailable
    }
  }

  async function saveAndRun() {
    await onAction(async () => {
      if (promptsDirty) {
        await api(`/campaigns/${detail.id}/prompts`, {
          method: 'PATCH',
          body: JSON.stringify({ company_prompt: companyPrompt, title_prompt: titlePrompt }),
        });
      }
      await api(`/campaigns/${detail.id}/run`, { method: 'POST' });
      setTab('Overview');
    }, 'Processing started.');
  }

  async function handleReplaceFiles() {
    if (!replaceCsv || !replaceIcp) return;
    const form = new FormData();
    form.append('csv', replaceCsv);
    form.append('icp', replaceIcp);
    await onAction(async () => {
      const uploaded = await api<{ promptError?: string }>(`/campaigns/${detail.id}/upload`, {
        method: 'POST',
        body: form,
      });
      setReplaceCsv(null);
      setReplaceIcp(null);
      if (uploaded.promptError) {
        throw new Error('Files imported, but prompt generation failed: ' + uploaded.promptError);
      }
      setTab('Prompts');
    }, 'Files imported and prompts generated. Review prompts before processing.');
  }

  const startItem = leads.total === 0 ? 0 : (page - 1) * 50 + 1;
  const endItem = Math.min(leads.total, page * 50);

  return (
    <div className="content">
      <button className="back" onClick={onBack}>
        ← Back to Campaigns
      </button>

      <div className="detail-heading">
        <div>
          <div className="eyebrow">CAMPAIGN · {detail.id.slice(0, 8).toUpperCase()}</div>
          <div className="title-with-badge">
            <h1>{detail.name}</h1>
            <span className={`badge ${detail.stage}`}>{stageLabel(detail.stage)}</span>
          </div>
          <p className="muted">
            Created {new Date(detail.created_at).toLocaleString()}
            {detail.csv_filename ? ` · ${detail.csv_filename}` : ''}
            {detail.icp_filename ? ` · ${detail.icp_filename}` : ''}
          </p>
        </div>

        <div className="header-actions">
          {detail.stage === 'ready' && (
            <button
              className="btn primary"
              disabled={busy || !detail.company_prompt || !detail.title_prompt}
              onClick={saveAndRun}
            >
              Start Processing →
            </button>
          )}
          {isRunning && (
            <button
              className="btn ghost"
              disabled={busy}
              onClick={() =>
                onAction(
                  () => api(`/campaigns/${detail.id}/stop`, { method: 'POST' }),
                  'Pause requested; the current batch will finish cleanly.',
                )
              }
            >
              Pause Processing
            </button>
          )}
          {['paused', 'failed'].includes(detail.stage) && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                onAction(
                  () => api(`/campaigns/${detail.id}/run`, { method: 'POST' }),
                  'Processing resumed from last completed batch.',
                )
              }
            >
              Retry / Resume Processing →
            </button>
          )}
          {detail.stage === 'complete' && (
            <button className="btn primary" onClick={onExport} disabled={busy}>
              ↓ Export Qualified CSV
            </button>
          )}
        </div>
      </div>

      <nav className="tabs" role="tablist">
        {(['Overview', 'Prompts', 'Files', 'Leads'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={tab === t ? 'selected' : ''}
          >
            {t}
            {t === 'Leads' && s.imported > 0 && <span className="tab-count">{fmt(s.imported)}</span>}
          </button>
        ))}
      </nav>

      {detail.stage === 'ready' && !detail.error && (!detail.company_prompt || !detail.title_prompt) && (
        <div className="alert error inline-alert" role="alert">
          Files are saved, but AI prompts are unavailable. Open Prompts and use Regenerate from ICP to retry without uploading again. Check provider status in Settings for the failure reason.
        </div>
      )}

      {detail.error && (
        <div className="alert error inline-alert recovery-alert" role="alert">
          <span>
            <strong>{detail.stage === 'ready' ? 'Prompt generation needs attention' : 'Processing needs attention'}</strong>
            <span className="recovery-message">{detail.error}</span>
            <small>{detail.stage === 'ready' ? 'Your files are saved. Retry without uploading again.' : 'Completed batches are saved. Retry resumes from the last completed batch.'}</small>
          </span>
          <div className="recovery-actions">
            <button type="button" disabled={busy} onClick={onProviderSettings}>Provider settings</button>
            {detail.stage === 'ready' && <button type="button" disabled={busy} onClick={() => onAction(
              () => api(`/campaigns/${detail.id}/generate-prompts`, { method: 'POST' }),
              'Prompts generated. Review them before processing.',
            )}>{busy ? 'Retrying...' : 'Retry prompt generation'}</button>}
          </div>
        </div>
      )}

      {tab === 'Overview' && (
        <>
          <div className="card progress-card">
            <div className="progress-title">
              <div>
                <span className="eyebrow">QUALIFICATION PIPELINE</span>
                <h2>
                  {detail.stage === 'complete'
                    ? 'Qualification complete'
                    : detail.stage === 'ready'
                      ? 'Ready to process — review prompts or start now'
                      : detail.stage === 'paused'
                        ? 'Processing paused'
                        : detail.stage === 'failed'
                          ? 'Needs attention — resume from last completed batch'
                          : detail.stage === 'company'
                            ? 'Scoring unique companies against ICP…'
                            : detail.stage === 'title'
                              ? 'Scoring buyer job titles on fit companies…'
                              : detail.stage === 'post'
                                ? 'Running email, domain, and name cleaning checks…'
                                : 'Waiting for files'}
                </h2>
              </div>
              <strong>{pct}%</strong>
            </div>

            <div className="progress-track">
              <div style={{ width: `${pct}%` }} />
            </div>

            <div className="steps">
              {STEPS.map((step, i) => {
                const st = stepState(detail, i);
                return (
                  <div className={`step ${st}`} key={step}>
                    <span>{st === 'done' ? '✓' : i + 1}</span>
                    {step}
                  </div>
                );
              })}
            </div>

            {isRunning && (
              <div className="live-ticker">
                <div className="ticker-cell">
                  <small>Leads Imported</small>
                  <strong>{fmt(s.imported)}</strong>
                </div>
                <div className="ticker-cell">
                  <small>After Cleaning</small>
                  <strong>{fmt(s.afterPreprocessing)}</strong>
                </div>
                <div className="ticker-cell">
                  <small>Companies Scored</small>
                  <strong>{fmt(companiesScored)}</strong>
                </div>
                <div className="ticker-cell">
                  <small>Titles Scored</small>
                  <strong>{fmt(titlesScored)}</strong>
                </div>
              </div>
            )}

            <div className="actions">
              {['paused', 'failed', 'complete'].includes(detail.stage) && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() =>
                    onAction(
                      () => api(`/campaigns/${detail.id}/reset`, { method: 'POST' }),
                      'Campaign reset to Ready. You can now edit prompts and re-run.',
                    )
                  }
                >
                  ↺ Reset & Edit Prompts
                </button>
              )}
              {detail.stage === 'ready' && (
                <>
                  <button type="button" className="btn ghost" onClick={() => setTab('Prompts')}>
                    Edit Prompts
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy || !detail.company_prompt || !detail.title_prompt}
                    onClick={saveAndRun}
                  >
                    Start Processing →
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="section-title">
            <h2>Campaign Summary</h2>
            <span>Funnel metrics & post-fit checks</span>
          </div>

          <div className="stat-grid-4">
            <div className="stat">
              <small>Total Imported</small>
              <strong>{fmt(s.imported)}</strong>
            </div>
            <div className="stat">
              <small>After Cleaning</small>
              <strong>{fmt(s.afterPreprocessing)}</strong>
            </div>
            <div className="stat">
              <small>Company Fit</small>
              <strong>{fmt(s.companyFit)}</strong>
            </div>
            <div className="stat">
              <small>Title Fit</small>
              <strong>{fmt(s.titleFit)}</strong>
            </div>
          </div>

          <div className="stat-grid-3">
            <div className="stat">
              <small>Dropped – Personal Email</small>
              <strong>{fmt(s.personalEmail)}</strong>
            </div>
            <div className="stat">
              <small>Dropped – Domain Mismatch</small>
              <strong>{fmt(s.domainMismatch)}</strong>
            </div>
            <div className="stat highlight">
              <small>Final Qualified Leads</small>
              <strong>
                {fmt(s.qualified)}
                {s.imported > 0 && (
                  <span className="metric-rate">
                    {Math.round((s.qualified / s.imported) * 100)}% of total
                  </span>
                )}
              </strong>
            </div>
          </div>

          <div className="card breakdown">
            <div className="card-heading">
              <div>
                <h2>Processing Breakdown</h2>
                <span>Every imported and dropped record accounted for</span>
              </div>
              {detail.stage === 'complete' && (
                <button type="button" className="btn ghost" onClick={() => setTab('Leads')}>
                  View Leads →
                </button>
              )}
            </div>
            {[
              ['Blank emails (dropped)', s.blankEmail],
              ['Malformed emails (dropped)', s.malformedEmail],
              ['Duplicate emails (dropped)', s.duplicateEmail],
              ['Company no fit', s.companyNoFit],
              ['Title no fit', s.titleNoFit],
              ['Personal email addresses (dropped)', s.personalEmail],
              ['Domain mismatches (dropped)', s.domainMismatch],
              ['Malformed CSV rows skipped', s.parseErrors],
            ].map(([labelText, value]) => (
              <div className="break-row" key={String(labelText)}>
                <span>{labelText}</span>
                <strong>{fmt(Number(value))}</strong>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'Prompts' && (
        <div className="prompt-section">
          <div className="prompt-grid">
            <div className="card prompt-card">
              <div className="card-heading">
                <div>
                  <h2>Company-Fit Prompt</h2>
                  <span>Company segment, headcount, geography, and signals</span>
                </div>
                <button
                  type="button"
                  className="btn-copy"
                  disabled={!companyPrompt}
                  onClick={() => void copyPrompt('company', companyPrompt)}
                >
                  {copiedWhich === 'company' ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
              <textarea
                value={companyPrompt}
                onChange={(e) => setCompanyPrompt(e.target.value)}
                disabled={detail.stage !== 'ready'}
                placeholder="Click 'Regenerate from ICP' to generate the company qualification prompt…"
              />
              <div className="prompt-foot">
                <span>{fmt(companyPrompt.length)} chars</span>
                {promptsDirty && detail.stage === 'ready' && (
                  <span className="dirty-tag">Unsaved edits</span>
                )}
              </div>
            </div>

            <div className="card prompt-card">
              <div className="card-heading">
                <div>
                  <h2>Title-Fit Prompt</h2>
                  <span>Primary & secondary decision-maker titles and seniority</span>
                </div>
                <button
                  type="button"
                  className="btn-copy"
                  disabled={!titlePrompt}
                  onClick={() => void copyPrompt('title', titlePrompt)}
                >
                  {copiedWhich === 'title' ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
              <textarea
                value={titlePrompt}
                onChange={(e) => setTitlePrompt(e.target.value)}
                disabled={detail.stage !== 'ready'}
                placeholder="Click 'Regenerate from ICP' to generate the title qualification prompt…"
              />
              <div className="prompt-foot">
                <span>{fmt(titlePrompt.length)} chars</span>
                {promptsDirty && detail.stage === 'ready' && (
                  <span className="dirty-tag">Unsaved edits</span>
                )}
              </div>
            </div>
          </div>

          <div className="prompt-actions">
            <span className="muted">
              {detail.stage === 'ready'
                ? 'Edit either prompt before starting. Prompts are locked once processing starts.'
                : 'Prompts are locked to keep qualification results reproducible. Reset campaign on Overview to edit.'}
            </span>
            {detail.stage === 'ready' && (
              <div className="prompt-btn-group">
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() =>
                    onAction(
                      () => api(`/campaigns/${detail.id}/generate-prompts`, { method: 'POST' }),
                      'Prompts regenerated from ICP PDF.',
                    )
                  }
                >
                  ↻ Regenerate from ICP
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy || !promptsDirty}
                  onClick={() =>
                    onAction(
                      () =>
                        api(`/campaigns/${detail.id}/prompts`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            company_prompt: companyPrompt,
                            title_prompt: titlePrompt,
                          }),
                        }),
                      'Prompts saved.',
                    )
                  }
                >
                  Save Prompts
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || companyPrompt.length < 50 || titlePrompt.length < 50}
                  onClick={saveAndRun}
                >
                  Save & Start Processing →
                </button>
              </div>
            )}
          </div>

          {detail.icp_text && (
            <div className="card icp-preview-card">
              <div className="card-heading">
                <div>
                  <h2>Extracted ICP Reference</h2>
                  <span>{detail.icp_filename} · {fmt(detail.icp_text.length)} characters extracted</span>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setShowIcpPreview((v) => !v)}
                >
                  {showIcpPreview ? 'Hide ICP text' : 'Show ICP text'}
                </button>
              </div>
              {showIcpPreview && <pre className="icp-text-pre">{detail.icp_text}</pre>}
            </div>
          )}
        </div>
      )}

      {tab === 'Files' && (
        <>
          <div className="card files-card">
            {filesError && <div className="settings-message error" role="alert">Could not load the import audit: {filesError}
              <button type="button" className="btn ghost" onClick={() => setReloadResults(value => value + 1)}>Try again</button>
            </div>}
            <div className="card-heading">
              <div>
                <h2>Source Files</h2>
                <span>Uploaded campaign inputs</span>
              </div>
              <button type="button" className="btn ghost" onClick={() => void onRefresh()}>
                ↻ Refresh
              </button>
            </div>
            <div className="file-info">
              <div className="file-icon">PDF</div>
              <div>
                <strong>{detail.icp_filename || 'No ICP uploaded'}</strong>
                <small>
                  Ideal Customer Profile · {fmt(detail.icp_text?.length || 0)} extracted characters
                </small>
              </div>
            </div>
            <div className="file-info">
              <div className="file-icon csv-icon">CSV</div>
              <div>
                <strong>{detail.csv_filename || 'No CSV uploaded'}</strong>
                <small>
                  {fmt(s.imported)} valid CSV rows imported · {fmt(s.parseErrors)} malformed records skipped
                </small>
              </div>
            </div>

            {importErrors.length > 0 && (
              <div className="error-list">
                <h3>Skipped Malformed CSV Rows (first 200)</h3>
                {importErrors.map((err, idx) => (
                  <p key={idx}>
                    <strong>Row {err.row_number}:</strong> {err.message}
                  </p>
                ))}
              </div>
            )}
          </div>

          {['draft', 'ready'].includes(detail.stage) && (
            <div className="card retry-files">
              <h2>Upload or Replace Inputs</h2>
              <p className="muted">Files can be replaced anytime before processing begins.</p>
              <div className="file-grid">
                <FileDropZone
                  label="Leads CSV"
                  hint="Choose or drop .csv"
                  accept=".csv,text/csv"
                  ext=".csv"
                  file={replaceCsv}
                  onFile={setReplaceCsv}
                />
                <FileDropZone
                  label="ICP PDF"
                  hint="Choose or drop .pdf"
                  accept=".pdf,application/pdf"
                  ext=".pdf"
                  file={replaceIcp}
                  onFile={setReplaceIcp}
                />
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !replaceCsv || !replaceIcp}
                  onClick={() => void handleReplaceFiles()}
                >
                  Upload & Generate Prompts
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'Leads' && (
        <div className="card table-card">
          <div className="card-heading leads-header">
            <div>
              <h2>Lead Results</h2>
              <span>
                {leadsLoading ? 'Loading results...' : leadsError ? 'Results unavailable' : fmt(leads.total) + ' matching records'} · Click any row for full audit details
              </span>
            </div>

            <div className="lead-controls">
              <input
                className="search-input"
                aria-label="Search leads"
                type="search"
                placeholder="Search email, name, company, title…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <select
                aria-label="Filter by Company Fit"
                value={companyFitFilter}
                onChange={(e) => {
                  setCompanyFitFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">Company Fit: All</option>
                <option value="fit">Company Fit: Fit</option>
                <option value="no_fit">Company Fit: No Fit</option>
                <option value="pending">Company Fit: Not Scored</option>
              </select>
              <select
                aria-label="Filter by Title Fit"
                value={titleFitFilter}
                onChange={(e) => {
                  setTitleFitFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">Title Fit: All</option>
                <option value="fit">Title Fit: Fit</option>
                <option value="no_fit">Title Fit: No Fit</option>
                <option value="pending">Title Fit: Not Scored</option>
              </select>
              <select
                aria-label="Filter by Final Status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">Status: All</option>
                {[
                  'qualified',
                  'personal_email',
                  'domain_mismatch',
                  'company_fit',
                  'company_no_fit',
                  'title_fit',
                  'title_no_fit',
                  'blank_email',
                  'malformed_email',
                  'duplicate_email',
                  'pending',
                ].map((st) => (
                  <option value={st} key={st}>
                    Status: {stageLabel(st)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn ghost"
                disabled={detail.stage !== 'complete' || busy}
                onClick={onExport}
              >
                ↓ Export CSV
              </button>
            </div>
          </div>

          {leadsError && <div className="settings-message error results-message" role="alert">
            <span>Could not load results: {leadsError}</span>
            <button type="button" className="btn ghost" onClick={() => setReloadResults(value => value + 1)}>Try again</button>
          </div>}
          {leadsLoading && <p className="results-loading" role="status">Loading matching leads...</p>}
          <div className="table-wrap" aria-busy={leadsLoading}>
            <table>
              <thead>
                <tr>
                  <th>EMAIL</th>
                  <th>FIRST NAME</th>
                  <th>COMPANY</th>
                  <th>TITLE</th>
                  <th>COMPANY FIT</th>
                  <th>TITLE FIT</th>
                  <th>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {!leadsLoading && !leadsError && leads.rows.map((lead) => {
                  const cFit = companyFitState(lead.status);
                  const tFit = titleFitState(lead.status);
                  const displayFirst = lead.cleaned_first_name || lead.first_name || '—';
                  const displayCompany = lead.cleaned_company_name || lead.company_name || '—';
                  const firstCleaned =
                    lead.cleaned_first_name && lead.cleaned_first_name !== lead.first_name;

                  return (
                    <tr key={lead.id} onClick={() => setInspectLead(lead)}>
                      <td title={lead.email || ''}><button type="button" className="lead-open" onClick={() => setInspectLead(lead)} aria-label={'View lead ' + (lead.email || 'row ' + lead.row_number)}>{lead.email || '—'}</button></td>
                      <td>
                        <span>{displayFirst}</span>
                        {firstCleaned && (
                          <span className="cleaned-tag" title={`Original: ${lead.first_name}`}>
                            cleaned
                          </span>
                        )}
                      </td>
                      <td>
                        <strong>{displayCompany}</strong>
                        {lead.company_domain && (
                          <div className="subcell">{lead.company_domain}</div>
                        )}
                      </td>
                      <td title={lead.job_title || ''}>{lead.job_title || '—'}</td>
                      <td>
                        {cFit === 'none' ? (
                          <span className="muted">—</span>
                        ) : (
                          <span className={`result ${cFit === 'fit' ? 'fit' : 'no-fit'}`}>
                            {cFit === 'fit' ? 'Fit' : 'No Fit'}
                          </span>
                        )}
                      </td>
                      <td>
                        {tFit === 'none' ? (
                          <span className="muted">—</span>
                        ) : (
                          <span className={`result ${tFit === 'fit' ? 'fit' : 'no-fit'}`}>
                            {tFit === 'fit' ? 'Fit' : 'No Fit'}
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`result ${
                            lead.status === 'qualified'
                              ? 'fit'
                              : ['company_no_fit', 'title_no_fit', 'personal_email', 'domain_mismatch', 'blank_email', 'malformed_email', 'duplicate_email'].includes(
                                    lead.status,
                                  )
                                ? 'no-fit'
                                : 'neutral'
                          }`}
                        >
                          {stageLabel(lead.status)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!leadsLoading && !leadsError && leads.rows.length === 0 && (
              <div className="empty compact">No leads match the current filters.</div>
            )}
          </div>

          <div className="pagination">
            <span>
              {leadsLoading ? 'Loading...' : leadsError ? 'Results unavailable' : startItem + '-' + endItem + ' of ' + fmt(leads.total)}
            </span>
            <div className="page-buttons">
              <button type="button" aria-label="Previous page" disabled={leadsLoading || !!leadsError || page <= 1} onClick={() => setPage(page - 1)}>
                ‹
              </button>
              {pageNumbers(page, Math.max(1, leads.pages)).map((p, idx) =>
                p === '...' ? (
                  <span key={`dots-${idx}`} className="dots">
                    …
                  </span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    disabled={leadsLoading || !!leadsError}
                    aria-label={"Page " + p}
                    aria-current={page === p ? "page" : undefined}
                    className={page === p ? 'active-page' : ''}
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </button>
                ),
              )}
              <button
                type="button"
                aria-label="Next page" disabled={leadsLoading || !!leadsError || page >= leads.pages}
                onClick={() => setPage(page + 1)}
              >
                ›
              </button>
            </div>
          </div>
        </div>
      )}

      {inspectLead && (
        <LeadInspectorModal lead={inspectLead} onClose={() => setInspectLead(null)} />
      )}
    </div>
  );
}
