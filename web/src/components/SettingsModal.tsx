import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { HealthStatus } from '../types';

type Props = {
  tokenInput: string;
  onChangeToken: (val: string) => void;
  onSave: () => void;
  onProviderChange: () => void;
  onClose: () => void;
};

export function SettingsModal({ tokenInput, onChangeToken, onSave, onClose, onProviderChange }: Props) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState('');

  const [checking, setChecking] = useState(false);
  const [personalConfigured, setPersonalConfigured] = useState(false);
  const [providerName, setProviderName] = useState('groq');
  const [providerModel, setProviderModel] = useState('openai/gpt-oss-20b');
  const [personalKey, setPersonalKey] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);
  const [providerError, setProviderError] = useState('');
  const defaults: Record<string, string> = {
    groq: 'openai/gpt-oss-20b',
    gemini: 'gemini-3.1-flash-lite',
    openai: 'gpt-4o-mini',
  };

  useEffect(() => {
    api<{ configured: boolean; provider: string; model: string }>('/provider')
      .then(settings => {
        setPersonalConfigured(settings.configured);
        setProviderName(settings.provider);
        setProviderModel(settings.model);
      })
      .catch(error => setProviderError(error.message));
  }, []);

  async function saveProvider(useShared = false) {
    setSavingProvider(true);
    setProviderError('');
    try {
      const settings = await api<{ configured: boolean }>('/provider', useShared
        ? { method: 'DELETE' }
        : { method: 'PUT', body: JSON.stringify({ provider: providerName, model: providerModel, apiKey: personalKey }) });
      setPersonalConfigured(settings.configured);
      setPersonalKey('');
      await checkHealth();
      onProviderChange();
    } catch (error) {
      setProviderError((error as Error).message);
    } finally {
      setSavingProvider(false);
    }
  }

  async function checkHealth() {
    setChecking(true);
    setHealthError('');
    try {
      setHealth(await api<HealthStatus>('/provider-health'));
    } catch (error) {
      setHealthError((error as Error).message);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => { void checkHealth(); }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="eyebrow">WORKSPACE</div>
            <h2>Settings & System Health</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            ×
          </button>
        </div>

        <div className="health-box">
          <div className="health-row">
            <span>PostgreSQL Database</span>
            <strong className={health?.db ? 'ok-text' : 'warn-text'}>
              {health?.db ? 'Connected' : healthError || 'Checking…'}
            </strong>
          </div>
          <div className="health-row">
            <span>LLM API Configuration</span>
            <strong className={health?.providerReady ? 'ok-text' : 'warn-text'}>
              {health ? (health.providerReady ? 'Verified (' + health.model + ')' : health.provider?.code || 'Unavailable') : 'Checking.'}
            </strong>
          </div>
          <div className="health-row">
            <span>Access Token Protection</span>
            <strong>{health ? (health.authRequired ? 'Enabled' : 'Open workspace') : '—'}</strong>
          </div>
        </div>

        {health?.provider && (
          <p className={health.providerReady ? 'muted small-help' : 'warn-text small-help'} role="status">
            {health.provider.message} {health.provider.checkedAt && 'Last checked ' + new Date(health.provider.checkedAt).toLocaleTimeString() + '.'}
          </p>
        )}
        <button type="button" className="btn ghost" disabled={checking} onClick={checkHealth}>
          {checking ? 'Checking provider...' : 'Check provider again'}
        </button>

        <h3>Use my own API key</h3>
        <p className="muted small-help">
          {personalConfigured ? 'This workspace uses your personal provider.' : 'This workspace uses the shared provider.'}
          {' '}If the shared quota is exhausted, save your own key and retry the existing campaign.
          Personal keys are encrypted on the server, scoped to this browser workspace, and never returned by the API.
        </p>
        <label className="field-label" htmlFor="personal-provider">AI provider</label>
        <select id="personal-provider" className="input" value={providerName} disabled={savingProvider}
          onChange={event => {
            setProviderName(event.target.value);
            setProviderModel(defaults[event.target.value]);
            setPersonalKey('');
          }}>
          <option value="groq">Groq</option>
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI</option>
        </select>
        <label className="field-label" htmlFor="personal-model">Model ID</label>
        <input id="personal-model" className="input" value={providerModel} disabled={savingProvider}
          onChange={event => setProviderModel(event.target.value)} />
        <label className="field-label" htmlFor="personal-key">Personal API key</label>
        <input id="personal-key" className="input" type="password" autoComplete="off" spellCheck={false}
          value={personalKey} disabled={savingProvider} placeholder="Enter a new key to save or replace"
          onChange={event => setPersonalKey(event.target.value)} />
        {providerError && <p className="warn-text small-help" role="alert">{providerError}</p>}
        <div className="form-actions">
          <button type="button" className="btn primary" disabled={savingProvider || !personalKey || !providerModel}
            onClick={() => saveProvider()}>
            {savingProvider ? 'Saving...' : 'Save personal key'}
          </button>
          {personalConfigured && <button type="button" className="btn ghost" disabled={savingProvider}
            onClick={() => saveProvider(true)}>Use shared provider</button>}
        </div>

        <label className="field-label" htmlFor="workspace-token">
          Workspace Access Token
        </label>
        <p className="muted small-help">
          Required only if the deployment sets <code>APP_ACCESS_TOKEN</code>. Stored in your browser session.
        </p>
        <input
          id="workspace-token"
          className="input"
          type="password"
          value={tokenInput}
          onChange={(e) => onChangeToken(e.target.value)}
          placeholder="Optional"
        />

        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={onSave}>
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
