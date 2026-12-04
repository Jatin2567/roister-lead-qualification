import { pool } from './db.js';
import { classify } from './llm.js';
import { cleanCompanyName, cleanFirstName, postFitReason } from './rules.js';
const running = new Set<string>();
const waiting = new Set<string>();
const BATCH = 20;

async function companyBatch(id: string, prompt: string): Promise<boolean> {
  const { rows } = await pool.query(`SELECT DISTINCT ON (company_key) company_key,company_name,company_domain,company_description,industry,employee_count,location
    FROM leads WHERE campaign_id=$1 AND status='pending' ORDER BY company_key,id LIMIT $2`,[id,BATCH]);
  if (!rows.length) return false;
  const keys = rows.map(r => r.company_key);
  const cached = await pool.query('SELECT company_key FROM company_decisions WHERE campaign_id=$1 AND company_key=ANY($2)',[id,keys]);
  const known = new Set(cached.rows.map(r => r.company_key));
  const missing = rows.filter(r => !known.has(r.company_key));
  if (missing.length) {
    const results = await classify(prompt,missing.map(r => ({key:r.company_key,data:{name:r.company_name,domain:r.company_domain,
      description:(r.company_description || '').slice(0,1500),industry:r.industry,employee_count:r.employee_count,location:r.location}})),'company');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const r of missing) { const d = results.get(r.company_key)!;
        await client.query(`INSERT INTO company_decisions(campaign_id,company_key,fit,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[id,r.company_key,d.fit,d.reason]); }
      await client.query('COMMIT');
    } catch(e) { await client.query('ROLLBACK'); throw e; } finally {client.release();}
  }
  await pool.query(`UPDATE leads l SET status=CASE WHEN d.fit THEN 'company_fit' ELSE 'company_no_fit' END, company_reason=d.reason
    FROM company_decisions d WHERE l.campaign_id=$1 AND l.status='pending' AND l.company_key=ANY($2)
    AND d.campaign_id=l.campaign_id AND d.company_key=l.company_key`,[id,keys]);
  return true;
}
async function titleBatch(id: string, prompt: string): Promise<boolean> {
  const {rows} = await pool.query(`SELECT DISTINCT ON (title_key) title_key,job_title FROM leads
    WHERE campaign_id=$1 AND status='company_fit' ORDER BY title_key,id LIMIT $2`,[id,BATCH]);
  if (!rows.length) return false;
  const keys = rows.map(r => r.title_key);
  const cached = await pool.query('SELECT title_key FROM title_decisions WHERE campaign_id=$1 AND title_key=ANY($2)',[id,keys]);
  const known = new Set(cached.rows.map(r => r.title_key));
  const missing = rows.filter(r => !known.has(r.title_key));
  if (missing.length) {
    const results = await classify(prompt,missing.map(r => ({key:r.title_key,data:{title:r.job_title}})),'title');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const r of missing) {const d=results.get(r.title_key)!;
        await client.query('INSERT INTO title_decisions(campaign_id,title_key,fit,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[id,r.title_key,d.fit,d.reason]);}
      await client.query('COMMIT');
    } catch(e) {await client.query('ROLLBACK');throw e;} finally {client.release();}
  }
  await pool.query(`UPDATE leads l SET status=CASE WHEN d.fit THEN 'title_fit' ELSE 'title_no_fit' END,title_reason=d.reason
    FROM title_decisions d WHERE l.campaign_id=$1 AND l.status='company_fit' AND l.title_key=ANY($2)
    AND d.campaign_id=l.campaign_id AND d.title_key=l.title_key`,[id,keys]);
  return true;
}
async function postBatch(id: string): Promise<boolean> {
  const {rows} = await pool.query(`SELECT id,email,company_domain,first_name,company_name FROM leads
    WHERE campaign_id=$1 AND status='title_fit' ORDER BY id LIMIT 500`,[id]);
  if (!rows.length) return false;
  const changes = rows.map(row => {
    const status = postFitReason(row.email, row.company_domain) ?? 'qualified';
    return { id: row.id, status,
      first: status === 'qualified' ? cleanFirstName(row.first_name || '') : null,
      company: status === 'qualified' ? cleanCompanyName(row.company_name || '') : null };
  });
  await pool.query(`UPDATE leads AS l SET status=b.status, cleaned_first_name=b.first, cleaned_company_name=b.company
    FROM jsonb_to_recordset($2::jsonb) AS b(id bigint,status text,first text,company text)
    WHERE l.campaign_id=$1 AND l.id=b.id AND l.status='title_fit'`,[id,JSON.stringify(changes)]);
  return true;
}
async function work(id: string) {
  const lock = await pool.connect();
  try {
    const acquired = await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok',[id]);
    if (!acquired.rows[0].ok) return;
    try {
      while (true) {
        const {rows} = await pool.query('SELECT stage,stop_requested,company_prompt,title_prompt FROM campaigns WHERE id=$1',[id]);
        const c=rows[0]; if (!c) return;
        if (c.stop_requested) {
          await pool.query(`UPDATE campaigns SET resume_stage=stage,stage='paused',updated_at=now() WHERE id=$1 AND stage NOT IN ('paused','complete','failed')`,[id]); return;
        }
        if (c.stage === 'ready') { await pool.query(`UPDATE campaigns SET stage='company',updated_at=now() WHERE id=$1`,[id]); continue; }
        if (c.stage === 'company') {if (await companyBatch(id,c.company_prompt)) continue;
          await pool.query(`UPDATE campaigns SET stage='title',updated_at=now() WHERE id=$1`,[id]);continue;}
        if (c.stage === 'title') {if (await titleBatch(id,c.title_prompt)) continue;
          await pool.query(`UPDATE campaigns SET stage='post',updated_at=now() WHERE id=$1`,[id]);continue;}
        if (c.stage === 'post') {if (await postBatch(id)) continue;
          await pool.query(`UPDATE campaigns SET stage='complete',updated_at=now() WHERE id=$1`,[id]);return;}
        return;
      }
    } finally {await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[id]);}
  } finally {lock.release();}
}
export function launch(id: string) {
  if (running.has(id)) return;
  if (running.size>=2) {waiting.add(id);return;}
  waiting.delete(id);
  running.add(id);
  void work(id).catch(async e => {
    console.error('Campaign processing failed',id,e);
    await pool.query(`UPDATE campaigns SET resume_stage=stage,stage='failed',error=$2,updated_at=now() WHERE id=$1`,[id,String(e?.message||e).slice(0,600)]).catch(console.error);
  }).finally(()=>{
    running.delete(id);
    const next=waiting.values().next().value;
    if(next)launch(next);
  });
}
export async function recoverJobs() {
  const {rows} = await pool.query(`SELECT id FROM campaigns WHERE stage IN ('company','title','post')`);
  rows.forEach(r => launch(r.id));
}
