CREATE TABLE IF NOT EXISTS campaigns (
  id uuid PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  icp_text text, icp_filename text, company_prompt text, title_prompt text,
  stage text NOT NULL DEFAULT 'draft', stop_requested boolean NOT NULL DEFAULT false,
  error text, resume_stage text, source_columns jsonb, imported_count integer NOT NULL DEFAULT 0,
  parse_error_count integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS leads (
  id bigserial PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  row_number integer NOT NULL, email text, email_norm text, first_name text, last_name text,
  company_name text, company_domain text, company_description text, industry text,
  employee_count text, location text, job_title text, company_key text, title_key text, extra jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending', company_reason text, title_reason text,
  cleaned_first_name text, cleaned_company_name text,
  UNIQUE(campaign_id, row_number)
);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(campaign_id,status,id);
CREATE INDEX IF NOT EXISTS leads_email_idx ON leads(campaign_id,email_norm);
CREATE INDEX IF NOT EXISTS leads_company_idx ON leads(campaign_id,company_domain);
CREATE INDEX IF NOT EXISTS leads_company_work_idx ON leads(campaign_id,status,company_key);
CREATE INDEX IF NOT EXISTS leads_title_work_idx ON leads(campaign_id,status,title_key);
CREATE TABLE IF NOT EXISTS import_errors (
  id bigserial PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  row_number integer, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS company_decisions (
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  company_key text NOT NULL, fit boolean NOT NULL, reason text NOT NULL,
  PRIMARY KEY(campaign_id,company_key)
);
CREATE TABLE IF NOT EXISTS title_decisions (
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title_key text NOT NULL, fit boolean NOT NULL, reason text NOT NULL,
  PRIMARY KEY(campaign_id,title_key)
);

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS owner_hash text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS csv_filename text;
CREATE INDEX IF NOT EXISTS campaigns_owner_idx ON campaigns(owner_hash,created_at DESC);

CREATE TABLE IF NOT EXISTS provider_credentials (
  owner_hash text PRIMARY KEY,
  provider text NOT NULL,
  model text NOT NULL,
  encrypted_key text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
