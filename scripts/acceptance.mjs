// Integration harness. The model stub lives only in this process.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import pg from 'pg';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { parse } from 'csv-parse/sync';

const [csvPath,pdfPath] = process.argv.slice(2);
if(!process.env.TEST_DATABASE_URL || !pdfPath)throw Error('Usage: set TEST_DATABASE_URL to a disposable database, build the app, then node scripts/acceptance.mjs leads.csv icp.pdf');
const db = new URL(process.env.TEST_DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(db.hostname))throw Error('Use a local test database.');
const original=await readFile(csvPath);
const pdf=await readFile(pdfPath);
let modelCalls=0;
const companyRequests=[];
const model=createServer(async(req,res)=>{
  let body=''; for await(const bytes of req)body+=bytes;
  const {messages}=JSON.parse(body);
  const [system,user]=messages.map(m=>m.content);
  let reply;
  if(system.startsWith('You write')) {
    assert.match(user,/Market Research/i);
    reply={company_prompt:'Classify each company against the active market research segment using explicit company facts.',title_prompt:'Classify each title against the primary and secondary buyer roles from this campaign profile.'};
  } else {
    const inputs=JSON.parse(user.split('Classify these independent records:\n').at(-1));
    modelCalls++;
    if(system.startsWith('You are classifying company'))companyRequests.push(...inputs.map(item=>item.data.name));
    if(inputs.some(item=>item.data.name?.startsWith('Recovery')))await delay(500);
    await delay(80);
    reply={results: inputs.map(({key,data})=>({key,decision: data.title==='Analyst' || data.name==='Outside Ltd'?'no_fit':'fit',reason:'Controlled integration fixture'}))};
  }
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
});
await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const port=process.env.TEST_APP_PORT||'45823';
const base='http://127.0.0.1:'+port;
function startApp(){
 const processHandle=spawn(process.execPath,['dist-server/index.js'],{env:{...process.env,NODE_ENV:'test',DATABASE_URL:db.href,PORT:port,APP_ACCESS_TOKEN:'',LLM_BASE_URL:'http://127.0.0.1:'+model.address().port,LLM_API_KEY:'test-only',LLM_MODEL:'fixture'},stdio:['ignore','pipe','pipe']});
 processHandle.stdout.on('data',b=>logs+=b);processHandle.stderr.on('data',b=>logs+=b);
 return processHandle;
}
let logs='';
let app=startApp();
let cookie='';
async function api(path,options={}) {
 const headers={...options.headers}; if(cookie)headers.cookie=cookie;
 const res=await fetch(base+'/api'+path,{...options,headers});
 cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie;
 if(!res.ok)throw Error((await res.text()).slice(0,500));
 return res.headers.get('content-type')?.includes('json')?res.json():res.text();
}
async function waitFor(fn,timeout=90000){
 const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(value)return value;await delay(120);}throw Error('Timed out waiting for test condition');
}
async function run(name,data,{pause=false,recover=false,expected,parseErrors=0}={}) {
 const campaign=await api('/campaigns',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
 const path='/campaigns/'+campaign.id;
 const form=new FormData();form.append('csv',new Blob([data]),'test.csv');form.append('icp',new Blob([pdf]),'profile.pdf');
 const upload=await api(path+'/upload',{method:'POST',body:form});assert.equal(upload.promptError,undefined);
 const pre=upload.summary;assert.equal(pre.parseErrors,parseErrors);
 if(expected)assert.deepEqual([pre.imported,pre.afterPreprocessing,pre.blankEmail,pre.malformedEmail,pre.duplicateEmail],expected);
 const detail=await api(path);
 await api(path+'/prompts',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({company_prompt:detail.company_prompt+' Preserve the decision reason.',title_prompt:detail.title_prompt})});
 assert.match((await api(path)).company_prompt,/Preserve the decision reason/);
 assert.equal((await fetch(base+'/api'+path)).status,404);
 await api(path+'/run',{method:'POST'});
 if(recover){
   await waitFor(async()=>{const d=await api(path);return d.summary.companiesScored>=20&&d.summary.pending>0;});
   const exited=once(app,'exit');app.kill();await exited;
   const client=new pg.Client({connectionString:db.href});await client.connect();
   let committed;
   try{
     committed=(await client.query(
       'SELECT DISTINCT l.company_name FROM company_decisions d JOIN leads l ON l.campaign_id=d.campaign_id AND l.company_key=d.company_key WHERE d.campaign_id=$1',[campaign.id]
     )).rows.map(row=>row.company_name);
   }finally{await client.end();}
   assert.ok(committed.length>=20 && committed.length<120);
   const requestBoundary=companyRequests.length;
   app=startApp();
   await waitFor(async()=>{if(app.exitCode!==null)throw Error(logs);try{return(await fetch(base+'/api/health')).ok;}catch{return false;}});
   await waitFor(async()=>{const d=await api(path);if(d.stage==='failed')throw Error(d.error);return d.stage==='complete';});
   const rescored=new Set(companyRequests.slice(requestBoundary));
   assert.ok(committed.every(name=>!rescored.has(name)),'Restart re-requested a committed company decision');
   console.log('PASS: killed and restarted the application after '+committed.length+' committed company decisions; automatic recovery completed without re-scoring them.');
 }
 if(pause){await api(path+'/stop',{method:'POST'});await waitFor(async()=>(await api(path)).stage==='paused');await api(path+'/run',{method:'POST'});}
 const done=await waitFor(async()=>{const d=await api(path);if(d.stage==='failed')throw Error(d.error);return d.stage==='complete'&&d;},240000);
 const s=done.summary;
 assert.equal(s.afterPreprocessing,s.companyFit+s.companyNoFit);
 assert.equal(s.companyFit,s.titleFit+s.titleNoFit);
 assert.equal(s.titleFit,s.qualified+s.personalEmail+s.domainMismatch);
 const out=parse(await api(path+'/export'),{columns:true,bom:true});
 assert.equal(out.length,s.qualified);
 const table=await api(path+'/leads?status=qualified&page=1');
 assert.equal(table.total,s.qualified);
 assert.ok(table.rows.length<=50);
 return {s,out};
}
try{
 await waitFor(async()=>{if(app.exitCode!==null)throw Error(logs);try{return (await fetch(base+'/api/health')).ok;}catch{return false;}});
 const supplied=await run('Provided sample – acceptance',original,{pause:true,expected:[337,210,114,6,7]});
 console.log('Provided CSV: 337 parsed, 210 after preprocessing. Summary and CSV export reconcile.');
 const header='Email,First Name,Title,Company Name,Company Website\n';
 const fixture=header+['a@acme.io,Dr. Mary Ann,Director,Acme Inc,acme.com','b@gmail.com,Bee,Director,Acme Inc,acme.com','c@other.com,Lee,Director,Acme Inc,acme.com','d@acme.com,D,Analyst,Acme Inc,acme.com','e@outside.com,E,Director,Outside Ltd,outside.com','wrong,width','f@acme.com,F,Director,Acme Inc,acme.com'].join('\n');
 const mixed=await run('Edge cases',fixture,{expected:[6,6,0,0,0],parseErrors:1});
 assert.deepEqual([mixed.s.companyNoFit,mixed.s.titleNoFit,mixed.s.personalEmail,mixed.s.domainMismatch,mixed.s.qualified],[1,1,1,1,2]);
 assert.equal(mixed.out[0]['First Name'],'Mary');assert.equal(mixed.out[0]['Company Name'],'Acme');
 const recoveryCsv=header+Array.from({length:120},(_,i)=>'person@recovery'+i+'.example,June,Director,Recovery '+i+' Inc,recovery'+i+'.example').join('\n');
 await run('Restart recovery',recoveryCsv,{recover:true,expected:[120,120,0,0,0]});
 const n=Number(process.env.TEST_LOAD_ROWS||0);
 if(n){const csv=header+Array.from({length:n},(_,i)=>'a'+i+'@acme.io,June,Director,Acme Inc,acme.com').join('\n');const before=modelCalls;const start=Date.now();const large=await run('Load test',csv,{expected:[n,n,0,0,0]});assert.equal(large.out.length,n);assert.equal(modelCalls-before,2);console.log(n+' rows imported, qualified and exported in '+((Date.now()-start)/1000).toFixed(1)+' s; 2 scoring requests with repeated company/title.');}
 console.log('PASS: original PDF extraction, prompt round trip, isolation, pause/resume, row error recovery, both fit stages and CSV export. Model responses were controlled locally.');
} catch(err){console.error(logs.slice(-2500));throw err;}
finally{app.kill();model.closeAllConnections();model.close();}
