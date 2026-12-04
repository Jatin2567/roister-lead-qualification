import React, { useRef, useState } from 'react';
import { formatBytes } from '../types';

type FileDropZoneProps = {
  label: string;
  hint: string;
  accept: string;
  ext: string;
  file: File | null;
  onFile: (file: File | null) => void;
};

export function FileDropZone({ label, hint, accept, ext, file, onFile }: FileDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && dropped.name.toLowerCase().endsWith(ext)) {
      onFile(dropped);
    }
  }

  return (
    <div
      className={`file-drop ${dragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only-input"
        onChange={(e) => onFile(e.target.files?.[0] || null)}
      />
      <span className="upload-icon">{file ? '✓' : '⇧'}</span>
      <strong>{label}</strong>
      {file ? (
        <div className="file-selected">
          <span className="file-pill">{file.name}</span>
          <small>{formatBytes(file.size)}</small>
          <button
            type="button"
            className="link-clear"
            onClick={(e) => {
              e.stopPropagation();
              onFile(null);
              if (inputRef.current) inputRef.current.value = '';
            }}
          >
            Change file
          </button>
        </div>
      ) : (
        <>
          <span className="drop-copy">
            Drag and drop your file here, or <span className="choose-link">choose file</span>
          </span>
          <small>{hint}</small>
        </>
      )}
    </div>
  );
}

type Props = {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, csv: File, icp: File) => Promise<void>;
};

export function CreateCampaign({ busy, onCancel, onSubmit }: Props) {
  const [name, setName] = useState('');
  const [csv, setCsv] = useState<File | null>(null);
  const [icp, setIcp] = useState<File | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!csv || !icp || name.trim().length < 2) return;
    await onSubmit(name.trim(), csv, icp);
  }

  return (
    <div className="content narrow">
      <button className="back" onClick={onCancel}>
        ← Back to Campaigns
      </button>
      <div className="eyebrow">NEW CAMPAIGN</div>
      <h1>Create Campaign</h1>
      <p className="muted">
        Upload your prospect CSV and Ideal Customer Profile PDF to auto-generate qualification prompts.
      </p>

      <form onSubmit={handleSubmit} className="card form-card">
        <label className="field-label" htmlFor="campaign-name">
          Campaign Name
        </label>
        <input
          id="campaign-name"
          className="input"
          placeholder="e.g. Honeybadger – Tech Companies"
          value={name}
          onChange={(e) => setName(e.target.value)}
          minLength={2}
          maxLength={120}
          required
        />

        <div className="file-grid">
          <FileDropZone
            label="Upload Leads CSV"
            hint="CSV (up to ~30,000+ rows)"
            accept=".csv,text/csv"
            ext=".csv"
            file={csv}
            onFile={setCsv}
          />
          <FileDropZone
            label="Upload ICP (PDF)"
            hint="PDF (ICP / Targeting Definition)"
            accept=".pdf,application/pdf"
            ext=".pdf"
            file={icp}
            onFile={setIcp}
          />
        </div>

        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !csv || !icp || name.trim().length < 2}>
            {busy ? 'Importing CSV & Generating Prompts…' : 'Create Campaign'}
          </button>
        </div>
      </form>
    </div>
  );
}
