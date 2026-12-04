import React from 'react';
import { companyFitState, Lead, stageLabel, titleFitState } from '../types';

type Props = {
  lead: Lead;
  onClose: () => void;
};

export function LeadInspectorModal({ lead, onClose }: Props) {
  const cFit = companyFitState(lead.status);
  const tFit = titleFitState(lead.status);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="eyebrow">LEAD RECORD · ROW #{lead.row_number}</div>
            <h2>
              {lead.cleaned_first_name || lead.first_name || 'Lead'}{' '}
              {lead.last_name || ''}
            </h2>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {lead.email || 'No email address'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close lead details">
            ×
          </button>
        </div>

        <div className="inspector-grid">
          <div className="inspector-item">
            <small>Final Status</small>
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
          </div>
          <div className="inspector-item">
            <small>Company Fit</small>
            {cFit === 'none' ? (
              <span>—</span>
            ) : (
              <span className={`result ${cFit === 'fit' ? 'fit' : 'no-fit'}`}>
                {cFit === 'fit' ? 'Fit' : 'No Fit'}
              </span>
            )}
          </div>
          <div className="inspector-item">
            <small>Title Fit</small>
            {tFit === 'none' ? (
              <span>—</span>
            ) : (
              <span className={`result ${tFit === 'fit' ? 'fit' : 'no-fit'}`}>
                {tFit === 'fit' ? 'Fit' : 'No Fit'}
              </span>
            )}
          </div>
          <div className="inspector-item">
            <small>Job Title</small>
            <strong>{lead.job_title || '—'}</strong>
          </div>
          <div className="inspector-item">
            <small>First Name (Raw → Cleaned)</small>
            <strong>
              {lead.first_name || '—'}
              {lead.cleaned_first_name && lead.cleaned_first_name !== lead.first_name
                ? ` → ${lead.cleaned_first_name}`
                : ''}
            </strong>
          </div>
          <div className="inspector-item">
            <small>Company (Raw → Cleaned)</small>
            <strong>
              {lead.company_name || '—'}
              {lead.cleaned_company_name && lead.cleaned_company_name !== lead.company_name
                ? ` → ${lead.cleaned_company_name}`
                : ''}
            </strong>
          </div>
          <div className="inspector-item">
            <small>Company Domain</small>
            <strong>{lead.company_domain || '—'}</strong>
          </div>
          <div className="inspector-item">
            <small>Industry</small>
            <strong>{lead.industry || '—'}</strong>
          </div>
          <div className="inspector-item">
            <small>Headcount</small>
            <strong>{lead.employee_count || '—'}</strong>
          </div>
          <div className="inspector-item">
            <small>Company Location</small>
            <strong>{lead.location || '—'}</strong>
          </div>
        </div>

        <div className="reason-stack">
          <div className="reason-box">
            <small>Company Fit Reason</small>
            <p>{lead.company_reason || 'Not evaluated yet.'}</p>
          </div>
          <div className="reason-box">
            <small>Title Fit Reason</small>
            <p>{lead.title_reason || 'Not evaluated (either pending or dropped before title scoring).'}</p>
          </div>
        </div>

        <div className="form-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
