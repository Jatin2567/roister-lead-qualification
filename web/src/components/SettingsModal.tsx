import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { HealthStatus } from '../types';

type Props = {
  tokenInput: string;
  onChangeToken: (val: string) => void;
  onSave: () => void;
  onProviderChange: () => void;
  onClose: () => void;
  initialSection?: 'connection' | 'personal' | 'access';
};

export function SettingsModal({ tokenInput, onChangeToken, onSave, onClose, onProviderChange, initialSection = 'connection' }: Props) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState('');

  const [checking, setChecking] = useState(false);
  const healthRequest = useRef(0);
  const [section, setSection] = useState(initialSection);
  const [personalConfigured, setPersonalConfigured] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = () => { if (!savingProvider) onClose(); };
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

  async function loadSettings() {
    setProviderError('');
    try {
      const settings = await api<{ configured: boolean; provider: string; model: string }>('/provider');
      setPersonalConfigured(settings.configured);
      setProviderName(settings.provider);
      setProviderModel(settings.model);
    } catch (error) {
      setProviderError((error as Error).message);
    }
  }

  useEffect(() => { void loadSettings(); }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
      if (event.key === 'Tab') {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]',
        ) || []).filter(element => element.offsetParent !== null);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) {
          event.preventDefault();
          dialog.current?.focus();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);

  async function saveProvider(useShared = false) {
    setSavingProvider(true);
    setProviderError('');
    setFeedback('');
    try {
      const settings = await api<{ configured: boolean }>('/provider', useShared
        ? { method: 'DELETE' }
        : { method: 'PUT', body: JSON.stringify({ provider: providerName, model: providerModel, apiKey: personalKey }) });
      setPersonalConfigured(settings.configured);
      setPersonalKey('');
      const result = await checkHealth();
      setFeedback(result?.providerReady
        ? (useShared ? 'Shared provider selected and verified.' : 'Personal key saved and provider verified.')
        : 'Settings saved. Check the provider status before processing.');
      onProviderChange();
    } catch (error) {
      setProviderError((error as Error).message);
    } finally {
      setSavingProvider(false);
    }
  }

  async function checkHealth() {
    const request = ++healthRequest.current;
    setChecking(true);
    setHealthError('');
    setHealth(null);
    try {
      const result = await api<HealthStatus>('/provider-health');
      if (request === healthRequest.current) setHealth(result);
      return result;
    } catch (error) {
      if (request === healthRequest.current) setHealthError((error as Error).message);
      return null;
    } finally {
      if (request === healthRequest.current) setChecking(false);
    }
  }

  useEffect(() => { void checkHealth(); }, []);

  return (
    <div className="modal-backdrop" onClick={event => {
      if (event.target === event.currentTarget) close.current();
    }}>
      <div ref={dialog} className="modal card settings-dialog" role="dialog" aria-modal="true"
        aria-labelledby="settings-title" tabIndex={-1}>
        <header className="settings-header">
          <div>
            <h2 id="settings-title">Workspace settings</h2>
            <p className="settings-mode">{personalConfigured === null
              ? (providerError ? 'Settings unavailable' : 'Loading workspace settings…')
              : personalConfigured ? 'Personal key' : 'Shared provider'}</p>
          </div>
          <button type="button" className="icon-btn" disabled={savingProvider} onClick={onClose} aria-label="Close settings">
            ×
          </button>
        </header>
        <nav className="settings-nav" aria-label="Settings sections">
          {(['connection', 'personal', 'access'] as const).map(item => (
            <button type="button" key={item} aria-pressed={section === item}
              disabled={savingProvider} onClick={() => setSection(item)}>
              {item === 'connection' ? 'Provider status' : item === 'personal' ? 'Personal key' : 'Workspace access'}
            </button>
          ))}
        </nav>
        <div className="settings-body">
        <section hidden={section !== 'connection'} aria-label="Provider status">
        <h3>Connection status</h3>
        <div className="health-box">
          <div className="health-row">
            <span>PostgreSQL Database</span>
            <strong className={health?.db ? 'ok-text' : 'warn-text'}>
              {health?.db ? 'Connected' : healthError ? 'Not verified' : 'Checking…'}
            </strong>
          </div>
          <div className="health-row">
            <span>AI provider</span>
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
            {health.provider.message} {health.provider.checkedAt && 'Last checked ' + new Date(health.provider.checkedAt).toLocaleString() + '.'}
          </p>
        )}
        <button type="button" className="btn ghost" disabled={checking} onClick={() => { void checkHealth(); }}>
          {checking ? 'Checking provider...' : 'Check provider again'}
        </button>

        <button type="button" className="btn ghost" onClick={() => setSection('personal')}>Use my own API key</button>
        {healthError && <div className="settings-message error" role="alert">{healthError}</div>}
        <p className="settings-help">This check sends a small request to the model. Successful results are cached for up to 60 seconds, and failures for up to 15 seconds.</p>
        </section>

        <section hidden={section !== 'personal'} aria-label="Personal provider key">
        <h3>Use my own API key</h3>
        <p className="settings-help">Use your provider account when shared capacity is exhausted. Your key is encrypted and belongs to this browser workspace. Your provider’s quota and billing limits apply.</p>
        <div className="settings-form-row">
        <div>
        <label className="field-label" htmlFor="personal-provider">AI provider</label>
        <select id="personal-provider" className="input" value={providerName} disabled={savingProvider || personalConfigured === null}
          onChange={event => {
            setProviderName(event.target.value);
            setProviderModel(defaults[event.target.value]);
            setPersonalKey('');
          }}>
          <option value="groq">Groq</option>
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI</option>
        </select>
        </div>
        <div>
        <label className="field-label" htmlFor="personal-model">Model ID</label>
        <input id="personal-model" className="input" value={providerModel} disabled={savingProvider || personalConfigured === null}
          onChange={event => setProviderModel(event.target.value)} />
        </div>
        </div>
        <label className="field-label" htmlFor="personal-key">Personal API key</label>
        <input id="personal-key" className="input" type="password" autoComplete="off" spellCheck={false}
          value={personalKey} disabled={savingProvider || personalConfigured === null} placeholder="Enter a new key to save or replace"
          onChange={event => setPersonalKey(event.target.value)} />
        {providerError && <div className="settings-message error" role="alert">{providerError}</div>}
        {personalConfigured === null && providerError && <button type="button" className="btn ghost"
          onClick={() => { void loadSettings(); }}>Reload provider settings</button>}
        {feedback && <div className={'settings-message ' + (health?.providerReady ? 'success' : 'warning')} role="status">{feedback}</div>}
        <div className="form-actions">
          <button type="button" className="btn primary" disabled={savingProvider || personalConfigured === null || !personalKey.trim() || !providerModel.trim()}
            onClick={() => saveProvider()}>
            {savingProvider ? 'Saving and checking…' : 'Save personal key'}
          </button>
          {personalConfigured && <button type="button" className="btn ghost" disabled={savingProvider || personalConfigured === null}
            onClick={() => saveProvider(true)}>Use shared provider</button>}
        </div>

        <p className="settings-help">Enter the key again when saving a new provider or model. Once saved, retry the existing campaign from its last completed batch.</p>
        </section>
        <section hidden={section !== 'access'} aria-label="Workspace access">
        <h3>Workspace access token</h3>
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
          <button type="button" className="btn primary" onClick={onSave}>Save access token</button>
        </div>
        </section>
        </div>
        <footer className="settings-footer">
          <button type="button" className="btn ghost" disabled={savingProvider} onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
