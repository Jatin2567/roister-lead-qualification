import React, { useState } from 'react';
import { Campaign, fmt, stageLabel } from '../types';

type Props = {
  campaigns: Campaign[];
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => Promise<void>;
  onExport: (campaign: Campaign) => Promise<void>;
};

export function CampaignList({ campaigns, onSelect, onCreate, onDelete, onExport }: Props) {
  const [search, setSearch] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);

  const totalImported = campaigns.reduce((acc, c) => acc + c.imported_count, 0);
  const totalQualified = campaigns.reduce((acc, c) => acc + c.qualified, 0);

  const filtered = campaigns.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.csv_filename || '').toLowerCase().includes(q) ||
      (c.icp_filename || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="content" onClick={() => setMenuId(null)}>
      <div className="page-heading">
        <div>
          <div className="eyebrow">LEAD INTELLIGENCE</div>
          <h1>Campaigns</h1>
          <p className="muted">
            Qualify companies and decision-makers against your ICP, at scale.
          </p>
        </div>
        <button className="btn primary" onClick={onCreate}>
          + Create Campaign
        </button>
      </div>

      <div className="metric-row">
        <div className="metric">
          <small>Total Campaigns</small>
          <strong>{fmt(campaigns.length)}</strong>
        </div>
        <div className="metric">
          <small>Leads Imported</small>
          <strong>{fmt(totalImported)}</strong>
        </div>
        <div className="metric highlight-metric">
          <small>Final Qualified Leads</small>
          <strong>
            {fmt(totalQualified)}
            {totalImported > 0 && (
              <span className="metric-rate">
                {Math.round((totalQualified / totalImported) * 100)}%
              </span>
            )}
          </strong>
        </div>
      </div>

      <div className="card table-card">
        <div className="card-heading">
          <div>
            <h2>Your campaigns</h2>
            <span>{fmt(filtered.length)} shown</span>
          </div>
          {campaigns.length > 0 && (
            <input
              className="search-input"
              type="search"
              placeholder="Filter campaigns..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </div>

        {filtered.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>CAMPAIGN NAME</th>
                  <th>LEADS</th>
                  <th>QUALIFIED</th>
                  <th>STATUS</th>
                  <th>CREATED</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const isRunning = ['company', 'title', 'post'].includes(c.stage);
                  return (
                    <tr key={c.id} onClick={() => onSelect(c.id)}>
                      <td>
                        <strong>{c.name}</strong>
                        {(c.csv_filename || c.icp_filename) && (
                          <div className="subcell">
                            {[c.csv_filename, c.icp_filename].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td>{fmt(c.imported_count)}</td>
                      <td>
                        <strong>{fmt(c.qualified)}</strong>
                        {c.imported_count > 0 && c.stage === 'complete' && (
                          <span className="rate-pill">
                            {Math.round((c.qualified / c.imported_count) * 100)}%
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${c.stage}`}>{stageLabel(c.stage)}</span>
                      </td>
                      <td>{new Date(c.created_at).toLocaleDateString()}</td>
                      <td className="action-cell" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Actions for ${c.name}`}
                          onClick={() => setMenuId(menuId === c.id ? null : c.id)}
                        >
                          ···
                        </button>
                        {menuId === c.id && (
                          <div className="row-menu">
                            <button
                              type="button"
                              onClick={() => {
                                setMenuId(null);
                                onSelect(c.id);
                              }}
                            >
                              Open campaign
                            </button>
                            {c.stage === 'complete' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuId(null);
                                  void onExport(c);
                                }}
                              >
                                Export qualified CSV
                              </button>
                            )}
                            <button
                              type="button"
                              className="danger"
                              disabled={isRunning}
                              title={isRunning ? 'Pause processing before deleting' : undefined}
                              onClick={() => {
                                setMenuId(null);
                                void onDelete(c.id);
                              }}
                            >
                              Delete campaign
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : campaigns.length > 0 ? (
          <div className="empty compact">
            <p>No campaigns match "{search}".</p>
          </div>
        ) : (
          <div className="empty">
            <div className="empty-icon">▤</div>
            <h3>No campaigns yet</h3>
            <p>Start by importing a leads CSV and an ICP PDF.</p>
            <button className="btn primary" onClick={onCreate}>
              + Create Campaign
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
