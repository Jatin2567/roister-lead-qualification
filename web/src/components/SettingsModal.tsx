import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { HealthStatus } from '../types';

type Props = {
  tokenInput: string;
  onChangeToken: (val: string) => void;
  onSave: () => void;
  onClose: () => void;
};

export function SettingsModal({ tokenInput, onChangeToken, onSave, onClose }: Props) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState('');

  useEffect(() => {
    api<HealthStatus>('/health')
      .then(setHealth)
      .catch((e: Error) => setHealthError(e.message));
  }, []);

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
            <strong className={health?.llmConfigured ? 'ok-text' : 'warn-text'}>
              {health ? (health.llmConfigured ? `Ready (${health.model})` : 'Missing LLM_API_KEY') : 'Checking…'}
            </strong>
          </div>
          <div className="health-row">
            <span>Access Token Protection</span>
            <strong>{health ? (health.authRequired ? 'Enabled' : 'Open workspace') : '—'}</strong>
          </div>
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
