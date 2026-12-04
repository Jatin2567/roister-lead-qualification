import { createReadStream } from 'node:fs';
import { parse } from 'csv-parse';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { validEmail, normalizeDomain, companyKey, titleKey } from './rules.js';
type Row = Record<string, string>;
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function pick(row: Row, ...names: string[]) {
  for (const name of names) {
    const value = row[key(name)]?.trim();
    if (value) return value;
  }
  return '';
}
function normalize(raw: Row) {
  const row = Object.fromEntries(Object.entries(raw).map(([header, value]) => [key(header), value]));
  const email = pick(row, 'Email', 'Email Address', 'Work Email').toLowerCase();
  const range = pick(row, 'Company Employee Count', 'Employee Count');
  const count = pick(row, 'Company Size');
  return {
    email, first: pick(row,'First Name'), last: pick(row,'Last Name'),
    company: pick(row,'Company Name','Organization','Company'),
    domain: normalizeDomain(pick(row,'Company Website','Company Domain','Website','Domain')),
    description: pick(row,'Company Description','Company SEO Description','Description'),
    industry: pick(row,'Company Industry','Industry'), count: [count && ('Reported size: '+count),range && ('Headcount band: '+range)].filter(Boolean).join('; '),
    location: pick(row,'Company Location','Company Country','Location'), title: pick(row,'Title','Job Title'),
  };
}
async function insertBatch(client: PoolClient, id: string, rows: Array<{rowNumber: number, raw: Row, status: string}>) {
  if (!rows.length) return;
  const values: unknown[] = [], tuples: string[] = [];
  for (const {rowNumber, raw, status} of rows) {
    const r = normalize(raw); const offset = values.length;
    values.push(id,rowNumber,r.email,r.email,r.first,r.last,r.company,r.domain,r.description,r.industry,r.count,r.location,r.title,
      companyKey({company_domain:r.domain,company_name:r.company,company_description:r.description,industry:r.industry,employee_count:r.count,location:r.location}),titleKey(r.title),JSON.stringify(raw),status);
    tuples.push(`(${Array.from({length: 17},(_,i)=>`$${offset+i+1}`).join(',')})`);
  }
  await client.query(`INSERT INTO leads(campaign_id,row_number,email,email_norm,first_name,last_name,company_name,company_domain,company_description,industry,employee_count,location,job_title,company_key,title_key,extra,status) VALUES ${tuples.join(',')}`,values);
}
export async function importCSV(id: string, path: string, inputs: { text: string, pdf: string, csv: string, company: string | null, title: string | null }) {
  const client = await pool.connect();
  let imported = 0, parseErrors = 0, rowNumber = 1;
  let sourceColumns: string[] = [];
  const errors: Array<{row: number, message: string}> = [];
  const seen = new Set<string>();
  try {
    await client.query('BEGIN');
    const campaign = await client.query('SELECT stage FROM campaigns WHERE id=$1 FOR UPDATE',[id]);
    if (!['draft','ready'].includes(campaign.rows[0]?.stage)) throw Object.assign(new Error('Campaign has already started'), { status: 409 });
    await client.query('DELETE FROM leads WHERE campaign_id=$1',[id]);
    await client.query('DELETE FROM import_errors WHERE campaign_id=$1',[id]);
    const parser = createReadStream(path).pipe(parse({ columns: (headers: string[]) => {
      if (!headers.some((h: string) => ['email','emailaddress','workemail'].includes(key(h)))) throw new Error('CSV needs an Email column');
      sourceColumns = headers; return headers;
    }, bom: true, skip_empty_lines: true, info:true, skip_records_with_error: true }));
    parser.on('skip',(err: Error & {lines?:number}) => {
      parseErrors++;
      if(errors.length<200) errors.push({row:err.lines || 0, message:err.message.slice(0,400)});
    });
    let batch: Array<{rowNumber: number,raw:Row,status:string}> = [];
    for await (const item of parser as AsyncIterable<{record: Row, info:{lines:number}}>) {
      const raw=item.record;
      rowNumber=item.info.lines; imported++;
      const email = normalize(raw).email;
      let status = !email ? 'blank_email' : !validEmail(email) ? 'malformed_email' : seen.has(email) ? 'duplicate_email' : 'pending';
      if (status === 'pending') seen.add(email);
      batch.push({rowNumber,raw,status});
      if (batch.length >= 50) { await insertBatch(client,id,batch); batch=[]; }
    }
    await insertBatch(client,id,batch);
    if(!sourceColumns.length || !imported) throw Object.assign(new Error("CSV contains no usable records"),{status:422});
    for (const e of errors) await client.query('INSERT INTO import_errors(campaign_id,row_number,message) VALUES($1,$2,$3)',[id,e.row,e.message]);
    await client.query('UPDATE campaigns SET imported_count=$2,parse_error_count=$3,source_columns=$4,stage=$5,icp_text=$6,icp_filename=$7,company_prompt=$8,title_prompt=$9,csv_filename=$10,error=NULL,updated_at=now() WHERE id=$1',[id,imported,parseErrors,JSON.stringify(sourceColumns),'ready',inputs.text,inputs.pdf,inputs.company,inputs.title,inputs.csv]);
    await client.query('COMMIT');
    return { imported, parseErrors };
  } catch(e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
