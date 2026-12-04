import pg from 'pg';
import { readFile } from 'node:fs/promises';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

export const pool = new pg.Pool({
  connectionString: url,
  max: 10,
  ssl: /neon\.tech/.test(url) ? { rejectUnauthorized: true } : undefined,
});

export async function migrate() {
  await pool.query(await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8'));
}

export async function summary(id: string) {
  const { rows } = await pool.query(
    `SELECT status, count(*)::int AS count FROM leads WHERE campaign_id=$1 GROUP BY status`,
    [id],
  );
  const counts: Record<string, number> = Object.fromEntries(rows.map((r) => [r.status, r.count]));
  const meta = await pool.query('SELECT imported_count, parse_error_count, (SELECT count(*)::int FROM company_decisions WHERE campaign_id=$1) AS companies, (SELECT count(*)::int FROM title_decisions WHERE campaign_id=$1) AS titles FROM campaigns WHERE id=$1', [id]);
  const imported = meta.rows[0]?.imported_count || 0;
  const n = (status: string) => counts[status] || 0;

  return {
    imported,
    companiesScored: meta.rows[0]?.companies ?? 0,
    titlesScored: meta.rows[0]?.titles ?? 0,
    parseErrors: meta.rows[0]?.parse_error_count || 0,
    blankEmail: n('blank_email'),
    malformedEmail: n('malformed_email'),
    duplicateEmail: n('duplicate_email'),
    afterPreprocessing: imported - n('blank_email') - n('malformed_email') - n('duplicate_email'),
    companyFit:
      n('company_fit') + n('title_fit') + n('title_no_fit') + n('qualified') + n('personal_email') + n('domain_mismatch'),
    companyNoFit: n('company_no_fit'),
    titleFit: n('title_fit') + n('qualified') + n('personal_email') + n('domain_mismatch'),
    titleNoFit: n('title_no_fit'),
    personalEmail: n('personal_email'),
    domainMismatch: n('domain_mismatch'),
    qualified: n('qualified'),
    pending: n('pending'),
  };
}
