export type Stats = {
  imported: number;
  companiesScored: number;
  titlesScored: number;
  parseErrors: number;
  blankEmail: number;
  malformedEmail: number;
  duplicateEmail: number;
  afterPreprocessing: number;
  companyFit: number;
  companyNoFit: number;
  titleFit: number;
  titleNoFit: number;
  personalEmail: number;
  domainMismatch: number;
  qualified: number;
  pending: number;
};

export type Campaign = {
  id: string;
  name: string;
  stage: string;
  created_at: string;
  updated_at: string;
  imported_count: number;
  qualified: number;
  csv_filename?: string | null;
  icp_filename?: string | null;
};

export type Detail = Campaign & {
  icp_text: string | null;
  icp_filename: string | null;
  csv_filename: string | null;
  company_prompt: string | null;
  title_prompt: string | null;
  error: string | null;
  resume_stage: string | null;
  summary: Stats;
};

export type Lead = {
  id: number;
  row_number: number;
  email: string;
  first_name: string;
  last_name: string | null;
  cleaned_first_name: string | null;
  company_name: string;
  cleaned_company_name: string | null;
  company_domain: string | null;
  industry: string | null;
  employee_count: string | null;
  location: string | null;
  job_title: string | null;
  status: string;
  company_reason: string | null;
  title_reason: string | null;
};

export type ImportErrorRow = {
  row_number: number;
  message: string;
};

export type HealthStatus = {
  providerReady: boolean;
  provider: { ok: boolean; code: string; message: string; checkedAt: string | null };
  ok: boolean;
  db: boolean;
  llmConfigured: boolean;
  model: string;
  authRequired: boolean;
};

export const fmt = (n: number = 0) => n.toLocaleString();

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const STAGE_LABELS: Record<string, string> = {
  draft: 'Draft',
  ready: 'Ready',
  company: 'Processing',
  title: 'Processing',
  post: 'Processing',
  complete: 'Completed',
  paused: 'Paused',
  failed: 'Needs attention',
  pending: 'Pending',
  blank_email: 'Blank email',
  malformed_email: 'Malformed email',
  duplicate_email: 'Duplicate email',
  company_fit: 'Company fit',
  company_no_fit: 'Company no fit',
  title_fit: 'Title fit',
  title_no_fit: 'Title no fit',
  personal_email: 'Personal email',
  domain_mismatch: 'Domain mismatch',
  qualified: 'Qualified',
};

export const stageLabel = (s: string) => STAGE_LABELS[s] || s.replaceAll('_', ' ');

export function stageProgress(d: Detail): number {
  const s = d.summary;
  const stage = ['paused', 'failed'].includes(d.stage) ? d.resume_stage : d.stage;
  if (stage === 'complete') return 100;
  if (stage === 'draft') return 0;
  if (stage === 'ready') return 20;
  if (stage === 'company') {
    return 20 + Math.round((40 * (s.companyFit + s.companyNoFit)) / Math.max(1, s.afterPreprocessing));
  }
  if (stage === 'title') {
    return 60 + Math.round((25 * (s.titleFit + s.titleNoFit)) / Math.max(1, s.companyFit));
  }
  if (stage === 'post') {
    return (
      85 +
      Math.round((14 * (s.qualified + s.personalEmail + s.domainMismatch)) / Math.max(1, s.titleFit))
    );
  }
  return 0;
}

export function companyFitState(status: string): 'fit' | 'no_fit' | 'none' {
  if (
    ['company_fit', 'title_fit', 'title_no_fit', 'qualified', 'personal_email', 'domain_mismatch'].includes(
      status,
    )
  ) {
    return 'fit';
  }
  if (status === 'company_no_fit') return 'no_fit';
  return 'none';
}

export function titleFitState(status: string): 'fit' | 'no_fit' | 'none' {
  if (['title_fit', 'qualified', 'personal_email', 'domain_mismatch'].includes(status)) {
    return 'fit';
  }
  if (status === 'title_no_fit') return 'no_fit';
  return 'none';
}
