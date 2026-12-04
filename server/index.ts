import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import pdfParse from 'pdf-parse';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { pool, migrate, summary } from './db.js';
import { importCSV } from './import.js';
import { generatePrompts } from './llm.js';
import { launch, recoverJobs } from './worker.js';

const app=express(); app.disable('x-powered-by'); app.use(express.json({limit:'1mb'}));
const asyncRoute=(fn:(req:Request,res:Response)=>Promise<void>)=>(req:Request,res:Response,next:NextFunction)=>{void fn(req,res).catch(next);};
const uuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function id(req:Request){if(!uuid(req.params.id)) throw Object.assign(new Error('Invalid campaign id'),{status:400});return req.params.id;}
const upload=multer({dest:tmpdir(),limits:{fileSize:Number(process.env.MAX_UPLOAD_MB||100)*1024*1024,files:2}}).fields([{name:'csv',maxCount:1},{name:'icp',maxCount:1}]);
app.get('/api/health',asyncRoute(async(_req,res)=>{await pool.query('SELECT 1');res.json({ok:true});}));
app.use('/api',(req,res,next)=>{
  const token=process.env.APP_ACCESS_TOKEN;
  if (token && req.headers['x-access-token'] !== token) {res.status(401).json({error:'Access token required'});return;}
  next();
});
// Each browser gets a private workspace on the publicly reachable application.
app.use('/api/campaigns',(req,res,next)=>{
  const supplied = req.headers.cookie?.match(/(?:^|; *)qualification_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session = supplied ?? randomBytes(32).toString('hex');
  if (!supplied) res.cookie('qualification_session',session,{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:30*86400000,path:'/'});
  res.locals.owner = createHash('sha256').update(session).digest('hex');
  next();
});
app.use('/api/campaigns/:id',(req,res,next)=>{
  if(!uuid(req.params.id)) {res.status(400).json({error:'Invalid campaign id'});return;}
  pool.query('SELECT 1 FROM campaigns WHERE id=$1 AND owner_hash=$2',[req.params.id,res.locals.owner])
    .then(result=>{if(!result.rowCount)res.status(404).json({error:'Campaign not found'});else next();}).catch(next);
});
app.get('/api/campaigns',asyncRoute(async(_req,res)=>{
  const {rows}=await pool.query(`SELECT c.id,c.name,c.stage,c.created_at,c.updated_at,c.imported_count,
    (SELECT count(*)::int FROM leads l WHERE l.campaign_id=c.id AND l.status='qualified') AS qualified
    FROM campaigns c WHERE c.owner_hash=$1 ORDER BY c.created_at DESC LIMIT 100`,[res.locals.owner]);res.json(rows);
}));
app.post('/api/campaigns',asyncRoute(async(req,res)=>{
  const name=String(req.body?.name||'').trim();if(name.length<2||name.length>120){res.status(400).json({error:'Campaign name must be 2–120 characters'});return;}
  const campaignId=randomUUID();await pool.query('INSERT INTO campaigns(id,name,owner_hash) VALUES($1,$2,$3)',[campaignId,name,res.locals.owner]);res.status(201).json({id:campaignId});
}));
app.get('/api/campaigns/:id',asyncRoute(async(req,res)=>{
  const campaignId=id(req);const {rows}=await pool.query('SELECT * FROM campaigns WHERE id=$1',[campaignId]);
  if(!rows[0]){res.status(404).json({error:'Campaign not found'});return;}
  res.json({...rows[0],summary:await summary(campaignId)});
}));
app.post('/api/campaigns/:id/upload',upload,asyncRoute(async(req,res)=>{
  const campaignId=id(req), files=req.files as Record<string,Express.Multer.File[]>|undefined;
  const csv=files?.csv?.[0],icp=files?.icp?.[0];
  const cleanup=async()=>{await Promise.allSettled([csv?.path,icp?.path].filter(Boolean).map(p=>unlink(p!)));};
  try {
    if(!csv||!icp||!csv.originalname.toLowerCase().endsWith('.csv')||!icp.originalname.toLowerCase().endsWith('.pdf')){
      res.status(400).json({error:'Upload one CSV and one PDF'});return;
    }
    const {rows}=await pool.query('SELECT stage FROM campaigns WHERE id=$1',[campaignId]);
    if(!rows[0]){res.status(404).json({error:'Campaign not found'});return;}
    if(rows[0].stage!=='draft' && rows[0].stage!=='ready'){res.status(409).json({error:'Cannot replace files after processing starts'});return;}
    const pdf=await pdfParse(await readFile(icp.path));const text=pdf.text.trim();
    if(text.length<80){res.status(422).json({error:'ICP PDF has no extractable text. Upload a text-based PDF.'});return;}
    // The CSV import transaction rolls back on failure. Never leave half an import.
    let promptError:string|undefined;
    let prompts:{company_prompt:string,title_prompt:string}|undefined;
    try { prompts=await generatePrompts(text); }
    catch(e){promptError=String((e as Error).message).slice(0,400);}
    await importCSV(campaignId,csv.path,{text,pdf:icp.originalname,csv:csv.originalname,company:prompts?.company_prompt??null,title:prompts?.title_prompt??null});
    res.json({ok:true,promptError,summary:await summary(campaignId)});
  } finally {await cleanup();}
}));
app.post('/api/campaigns/:id/generate-prompts',asyncRoute(async(req,res)=>{
  const campaignId=id(req);const {rows}=await pool.query('SELECT icp_text,stage FROM campaigns WHERE id=$1',[campaignId]);
  if(!rows[0]?.icp_text){res.status(400).json({error:'Upload the ICP first'});return;}
  if(rows[0].stage!=='ready'){res.status(409).json({error:'Prompts are locked after processing starts'});return;}
  const p=await generatePrompts(rows[0].icp_text);
  const saved=await pool.query("UPDATE campaigns SET company_prompt=$2,title_prompt=$3,updated_at=now() WHERE id=$1 AND stage='ready' AND icp_text=$4",[campaignId,p.company_prompt,p.title_prompt,rows[0].icp_text]);
  if(!saved.rowCount){res.status(409).json({error:'Campaign inputs changed during prompt generation'});return;}res.json(p);
}));
app.patch('/api/campaigns/:id/prompts',asyncRoute(async(req,res)=>{
  const campaignId=id(req), company=String(req.body?.company_prompt||''),title=String(req.body?.title_prompt||'');
  if(company.length<50||title.length<50||company.length>15000||title.length>15000){res.status(400).json({error:'Each prompt must be 50–15,000 characters'});return;}
  const result=await pool.query(`UPDATE campaigns SET company_prompt=$2,title_prompt=$3,updated_at=now()
    WHERE id=$1 AND stage='ready' RETURNING id`,[campaignId,company,title]);
  if(!result.rowCount){res.status(409).json({error:'Prompts can only be edited before processing'});return;}res.json({ok:true});
}));
app.post('/api/campaigns/:id/run',asyncRoute(async(req,res)=>{
  const campaignId=id(req);
  const result=await pool.query(`UPDATE campaigns SET stage=CASE WHEN stage IN ('paused','failed') THEN resume_stage ELSE 'company' END,
    stop_requested=false,error=NULL,updated_at=now() WHERE id=$1 AND stage IN ('ready','paused','failed')
    AND company_prompt IS NOT NULL AND title_prompt IS NOT NULL RETURNING id`,[campaignId]);
  if(!result.rowCount){res.status(409).json({error:'Upload files and save prompts before starting, or pause a running job'});return;}
  launch(campaignId);res.json({ok:true});
}));
app.post('/api/campaigns/:id/stop',asyncRoute(async(req,res)=>{
  const result=await pool.query(`UPDATE campaigns SET stop_requested=true WHERE id=$1 AND stage IN ('company','title','post') RETURNING id`,[id(req)]);
  if(!result.rowCount){res.status(409).json({error:'No running job'});return;}res.json({ok:true});
}));
app.get('/api/campaigns/:id/leads',asyncRoute(async(req,res)=>{
  const campaignId=id(req), page=Math.min(10000,Math.max(1,Number(req.query.page)||1)),limit=50;
  const allowed=new Set(['all','pending','blank_email','malformed_email','duplicate_email','company_fit','company_no_fit','title_fit','title_no_fit','personal_email','domain_mismatch','qualified']);
  const filter=String(req.query.status||'all');if(!allowed.has(filter)){res.status(400).json({error:'Invalid status'});return;}
  const where=filter==='all'?'':' AND status=$2';const args=filter==='all'?[campaignId]:[campaignId,filter];
  const [data,count]=await Promise.all([
    pool.query(`SELECT id,row_number,email,first_name,cleaned_first_name,company_name,cleaned_company_name,company_domain,job_title,status,company_reason,title_reason FROM leads WHERE campaign_id=$1${where} ORDER BY id LIMIT 50 OFFSET ${limit*(page-1)}`,args),
    pool.query(`SELECT count(*)::int AS total FROM leads WHERE campaign_id=$1${where}`,args)
  ]);res.json({rows:data.rows,total:count.rows[0].total,page,pages:Math.ceil(count.rows[0].total/limit)});
}));
app.get('/api/campaigns/:id/errors',asyncRoute(async(req,res)=>{
  const {rows}=await pool.query('SELECT row_number,message FROM import_errors WHERE campaign_id=$1 ORDER BY id LIMIT 200',[id(req)]);res.json(rows);
}));
function csvCell(v:unknown){let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s=`'${s}`;return `"${s.replace(/"/g,'""')}"`;}
app.get('/api/campaigns/:id/export',asyncRoute(async(req,res)=>{
  const campaignId=id(req);
  const c=await pool.query('SELECT stage,source_columns FROM campaigns WHERE id=$1',[campaignId]);
  if(c.rows[0]?.stage!=='complete'){res.status(409).json({error:'Export is available after processing completes'});return;}
  res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition',`attachment; filename="qualified-${campaignId}.csv"`);
  const columns:string[]=c.rows[0].source_columns||[];
  if(!columns.length)columns.push('Email','First Name','Company Name','Title');
  columns.push('Company Fit','Title Fit','Company Fit Reason','Title Fit Reason');
  res.write('\ufeff'+columns.map(csvCell).join(',')+'\r\n');
  let last=0;
  while(!res.destroyed){
    const {rows}=await pool.query(`SELECT id,email,cleaned_first_name,cleaned_company_name,company_reason,title_reason,extra
      FROM leads WHERE campaign_id=$1 AND status='qualified' AND id>$2 ORDER BY id LIMIT 250`,[campaignId,last]);
    if(!rows.length)break;
    for(const r of rows){last=r.id;const values=columns.map(k=>{
      if(k==='Company Fit'||k==='Title Fit')return 'fit';
      if(k==='Company Fit Reason')return r.company_reason;
      if(k==='Title Fit Reason')return r.title_reason;
      if(k==='First Name')return r.cleaned_first_name;
      if(['Company Name','Company Name for Emails','Organization'].includes(k))return r.cleaned_company_name;
      return r.extra[k]??'';
    });const line=values.map(csvCell).join(',')+'\r\n';
      if(!res.write(line))await once(res,'drain');}
  }
  res.end();
}));
app.use('/api',(_req,res)=>res.status(404).json({error:'Not found'}));
app.use(express.static(join(process.cwd(),'dist')));
app.get('*',(_req,res)=>res.sendFile(join(process.cwd(),'dist','index.html')));
app.use((err:Error & {status?:number,code?:string},_req:Request,res:Response,_next:NextFunction)=>{
  console.error(err);if(!res.headersSent)res.status(err.status|| (err.code==='LIMIT_FILE_SIZE'?413:500)).json({error:err.message||'Unexpected error'});
});
await migrate();await recoverJobs();
app.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log(`Lead list server on port ${process.env.PORT||3000}`));
