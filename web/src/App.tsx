import React, { useEffect, useRef, useState } from 'react';
import { api, getAccessToken, setAccessToken } from './api';
import { CampaignDetail } from './components/CampaignDetail';
import { CampaignList } from './components/CampaignList';
import { CreateCampaign } from './components/CreateCampaign';
import { SettingsModal } from './components/SettingsModal';
import { Campaign, Detail, HealthStatus } from './types';

export function App() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [initialTab, setInitialTab] = useState<'Overview' | 'Prompts' | 'Files' | 'Leads'>('Overview');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'connection' | 'personal' | 'access'>('connection');
  const [provider, setProvider] = useState<HealthStatus['provider'] | null>(null);
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [tokenInput, setTokenInput] = useState(getAccessToken());

  async function refreshProvider() {
    setCheckingProvider(true);
    try {
      const health = await api<HealthStatus>('/provider-health');
      setProvider(health.provider);
    } catch (error) {
      setProvider({ ok: false, code: 'check_failed', message: (error as Error).message, checkedAt: null });
    } finally {
      setCheckingProvider(false);
    }
  }

  async function refreshList() {
    try {
      setCampaigns(await api<Campaign[]>('/campaigns'));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function refreshDetail(id: string) {
    try {
      const result = await api<Detail>(`/campaigns/${id}`);
      if (selectedRef.current === id) setDetail(result);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void refreshList();
    void refreshProvider();
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (detail?.stage === 'failed' || detail?.stage === 'complete') void refreshProvider();
  }, [detail?.id, detail?.stage]);

  function openSettings(section: 'connection' | 'personal' | 'access' = 'connection') {
    setSettingsSection(section);
    setShowSettings(true);
  }

  useEffect(() => {
    if (!selected) return;
    void refreshDetail(selected);
    const interval = setInterval(() => {
      void refreshDetail(selected);
      void refreshList();
    }, 2000);
    return () => clearInterval(interval);
  }, [selected]);

  function openCampaign(id: string, tab: 'Overview' | 'Prompts' | 'Files' | 'Leads' = 'Overview') {
    setSelected(id);
    setInitialTab(tab);
    setDetail(null);
    setCreating(false);
    setError('');
    setNotice('');
  }

  async function handleCreate(name: string, csv: File, icp: File) {
    setBusy(true);
    setError('');
    setNotice('');
    let createdId = '';
    try {
      const created = await api<{ id: string }>('/campaigns', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      createdId = created.id;

      const form = new FormData();
      form.append('csv', csv);
      form.append('icp', icp);
      const uploaded = await api<{ promptError?: string }>(`/campaigns/${createdId}/upload`, {
        method: 'POST',
        body: form,
      });

      await refreshList();
      void refreshProvider();
      openCampaign(createdId, 'Prompts');
      setNotice(
        uploaded.promptError
          ? `Files imported. Prompt generation needs attention: ${uploaded.promptError}`
          : 'Files imported and prompts generated. Review or edit them below, then start processing.',
      );
    } catch (e) {
      if (createdId) {
        await refreshList();
        openCampaign(createdId, 'Files');
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runAction(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(success);
      await refreshList();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      void refreshProvider();
      if (selected) await refreshDetail(selected);
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this campaign and all its imported leads?')) return;
    await runAction(
      () => api(`/campaigns/${id}`, { method: 'DELETE' }),
      'Campaign deleted.',
    );
  }

  async function exportCSV(campaignId: string, campaignName: string) {
    setBusy(true);
    setError('');
    try {
      const token = getAccessToken();
      const response = await fetch(`/api/campaigns/${campaignId}/export`, {
        headers: token ? { 'x-access-token': token } : {},
      });
      if (!response.ok) {
        const body = (await response.json()) as { error?: string };
        throw new Error(body.error || 'Export failed');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${campaignName.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'qualified'}-leads.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div
          className="logo"
          onClick={() => {
            setSelected(null);
            setDetail(null);
            setCreating(false);
          }}
        >
          roister<span className="logo-dot">.</span>
        </div>

        <div className="side-caption">WORKSPACE</div>
        <button
          type="button"
          className={`side-link ${!showSettings ? 'active' : ''}`}
          onClick={() => {
            setSelected(null);
            setDetail(null);
            setCreating(false);
            void refreshList();
          }}
        >
          <span>▤</span> Campaigns
        </button>
        <button
          type="button"
          className={`side-link ${showSettings ? 'active' : ''}`}
          onClick={() => openSettings()}
        >
          <span>⚙</span> Settings
        </button>

        <div className="sidebar-footer">
          <div className="avatar">R</div>
          <div>
            <strong>Qualification Studio</strong>
            <small>Lead pipeline v1.0</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumb">
            Workspace <span>/</span> Campaigns
            {creating && (
              <>
                <span>/</span> New Campaign
              </>
            )}
            {detail && (
              <>
                <span>/</span> {detail.name}
              </>
            )}
          </div>
          <button type="button" className="top-right provider-indicator" onClick={() => openSettings()}
            title={provider?.checkedAt ? 'Last provider check: ' + new Date(provider.checkedAt).toLocaleString() : 'Open provider status'}>
            <span className={'online-dot ' + (checkingProvider || !provider ? 'checking' : provider.ok ? '' : 'unavailable')} />
            {checkingProvider || !provider ? 'Checking AI provider' : provider.ok ? 'AI provider verified' : 'AI provider needs attention'}
          </button>
        </header>

        {provider && !provider.ok && !detail?.error && (
          <div className="alert error" role="alert">
            <span>{provider.message}</span>
            <button type="button" onClick={() => openSettings('personal')}>Use my own API key</button>
            <button type="button" disabled={checkingProvider} onClick={refreshProvider}>
              {checkingProvider ? 'Checking...' : 'Check provider again'}
            </button>
          </div>
        )}

        {error && error !== detail?.error && (
          <div className="alert error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="alert success" role="status">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
              ×
            </button>
          </div>
        )}

        {creating ? (
          <CreateCampaign
            busy={busy}
            onCancel={() => setCreating(false)}
            onSubmit={handleCreate}
          />
        ) : !selected ? (
          <CampaignList
            campaigns={campaigns}
            onSelect={(id) => openCampaign(id, 'Overview')}
            onCreate={() => {
              setCreating(true);
              setError('');
              setNotice('');
            }}
            onDelete={handleDelete}
            onExport={(c) => exportCSV(c.id, c.name)}
          />
        ) : detail ? (
          <CampaignDetail
            key={`${detail.id}-${initialTab}`}
            detail={detail}
            busy={busy}
            initialTab={initialTab}
            onBack={() => {
              setSelected(null);
              setDetail(null);
              void refreshList();
            }}
            onAction={runAction}
            onExport={() => exportCSV(detail.id, detail.name)}
            onRefresh={() => refreshDetail(detail.id)}
            onProviderSettings={() => openSettings()}
          />
        ) : (
          <div className="content">
            <div className="card empty">Loading campaign…</div>
          </div>
        )}
      </main>

      {showSettings && (
        <SettingsModal
          initialSection={settingsSection}
          onProviderChange={() => { void refreshProvider(); }}
          tokenInput={tokenInput}
          onChangeToken={setTokenInput}
          onClose={() => setShowSettings(false)}
          onSave={() => {
            setAccessToken(tokenInput);
            setShowSettings(false);
            setError('');
            void refreshList();
            if (selected) void refreshDetail(selected);
          }}
        />
      )}
    </div>
  );
}
