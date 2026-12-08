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
import { getProviderHealth, getCachedProviderHealth } from './provider.js';
import { getWorkspaceProvider, getPersonalProviderSettings, savePersonalProvider, removePersonalProvider } from './provider-credentials.js';
import { launch, recoverJobs } from './worker.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function campaignIdParam(req: Request): string {
  if (!isUuid(req.params.id)) {
    throw Object.assign(new Error('Invalid campaign id'), { status: 400 });
  }
  return req.params.id;
}

const upload = multer({
  dest: tmpdir(),
  limits: {
    fileSize: Number(process.env.MAX_UPLOAD_MB || 100) * 1024 * 1024,
    files: 2,
  },
}).fields([
  { name: 'csv', maxCount: 1 },
  { name: 'icp', maxCount: 1 },
]);

app.get(
  '/api/health',
  asyncRoute(async (_req, res) => {
    await pool.query('SELECT 1');
    const provider = getCachedProviderHealth();
    res.json({
      ok: true,
      db: true,
      provider,
      providerReady: provider.ok,
      llmConfigured: Boolean(process.env.LLM_API_KEY?.trim()),
      model: process.env.LLM_MODEL || 'gemini-3.1-flash-lite',
      authRequired: Boolean(process.env.APP_ACCESS_TOKEN),
    });
  }),
);

app.use('/api', (req, res, next) => {
  const token = process.env.APP_ACCESS_TOKEN;
  if (token && req.headers['x-access-token'] !== token) {
    res.status(401).json({ error: 'Access token required' });
    return;
  }
  next();
});

// Scope campaigns, leads, and exports to the creating browser via an HTTP-only session cookie.
app.use((req, res, next) => {
  const supplied = req.headers.cookie?.match(/(?:^|; *)qualification_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session = supplied ?? randomBytes(32).toString('hex');
  if (!supplied) {
    res.cookie('qualification_session', session, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: 30 * 86_400_000,
      path: '/',
    });
  }
  res.locals.owner = createHash('sha256').update(session).digest('hex');
  next();
});

app.get(['/api/provider-health', '/api/ready'], asyncRoute(async (req, res) => {
  await pool.query('SELECT 1');
  const config = await getWorkspaceProvider(res.locals.owner);
  const provider = await getProviderHealth(config);
  const readiness = req.path === '/api/ready';
  res.status(readiness && !provider.ok ? 503 : 200).json({
    ok: readiness ? provider.ok : true,
    db: true,
    provider,
    providerReady: provider.ok,
    llmConfigured: Boolean(config.apiKey),
    model: config.model,
    authRequired: Boolean(process.env.APP_ACCESS_TOKEN),
  });
}));

app.get('/api/provider', asyncRoute(async (_req, res) => {
  res.json(await getPersonalProviderSettings(res.locals.owner));
}));

app.put('/api/provider', asyncRoute(async (req, res) => {
  await savePersonalProvider(
    res.locals.owner,
    String(req.body?.provider || ''),
    String(req.body?.model || '').trim(),
    String(req.body?.apiKey || '').trim(),
  );
  res.json(await getPersonalProviderSettings(res.locals.owner));
}));

app.delete('/api/provider', asyncRoute(async (_req, res) => {
  await removePersonalProvider(res.locals.owner);
  res.json(await getPersonalProviderSettings(res.locals.owner));
}));

app.use('/api/campaigns/:id', (req, res, next) => {
  if (!isUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid campaign id' });
    return;
  }
  pool
    .query('SELECT 1 FROM campaigns WHERE id=$1 AND owner_hash=$2', [req.params.id, res.locals.owner])
    .then((result) => {
      if (!result.rowCount) {
        res.status(404).json({ error: 'Campaign not found' });
      } else {
        next();
      }
    })
    .catch(next);
});

app.get(
  '/api/campaigns',
  asyncRoute(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.stage, c.created_at, c.updated_at, c.imported_count,
              c.csv_filename, c.icp_filename,
              (SELECT count(*)::int FROM leads l WHERE l.campaign_id=c.id AND l.status='qualified') AS qualified
       FROM campaigns c
       WHERE c.owner_hash = $1
       ORDER BY c.created_at DESC
       LIMIT 100`,
      [res.locals.owner],
    );
    res.json(rows);
  }),
);

app.post(
  '/api/campaigns',
  asyncRoute(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (name.length < 2 || name.length > 120) {
      res.status(400).json({ error: 'Campaign name must be 2–120 characters' });
      return;
    }
    const id = randomUUID();
    await pool.query('INSERT INTO campaigns(id, name, owner_hash) VALUES($1, $2, $3)', [
      id,
      name,
      res.locals.owner,
    ]);
    res.status(201).json({ id });
  }),
);

app.get(
  '/api/campaigns/:id',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const { rows } = await pool.query('SELECT * FROM campaigns WHERE id=$1', [id]);
    if (!rows[0]) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json({ ...rows[0], summary: await summary(id) });
  }),
);

app.delete(
  '/api/campaigns/:id',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const { rows } = await pool.query('SELECT stage FROM campaigns WHERE id=$1', [id]);
    if (!rows[0]) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    if (['company', 'title', 'post'].includes(rows[0].stage)) {
      res.status(409).json({ error: 'Pause processing before deleting an active campaign' });
      return;
    }
    await pool.query('DELETE FROM campaigns WHERE id=$1', [id]);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/campaigns/:id/upload',
  upload,
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const csv = files?.csv?.[0];
    const icp = files?.icp?.[0];
    const cleanup = async () => {
      await Promise.allSettled([csv?.path, icp?.path].filter(Boolean).map((p) => unlink(p!)));
    };

    try {
      if (
        !csv ||
        !icp ||
        !csv.originalname.toLowerCase().endsWith('.csv') ||
        !icp.originalname.toLowerCase().endsWith('.pdf')
      ) {
        res.status(400).json({ error: 'Upload one .csv leads file and one .pdf ICP file' });
        return;
      }

      const { rows } = await pool.query('SELECT stage FROM campaigns WHERE id=$1', [id]);
      if (!rows[0]) {
        res.status(404).json({ error: 'Campaign not found' });
        return;
      }
      if (!['draft', 'ready'].includes(rows[0].stage)) {
        res.status(409).json({ error: 'Cannot replace files after processing starts' });
        return;
      }

      const pdf = await pdfParse(await readFile(icp.path));
      const text = pdf.text.trim();
      if (text.length < 80) {
        res.status(422).json({ error: 'ICP PDF has no extractable text. Upload a text-based PDF.' });
        return;
      }

      let promptError: string | undefined;
      let prompts: { company_prompt: string; title_prompt: string } | undefined;
      try {
        prompts = await generatePrompts(text, await getWorkspaceProvider(res.locals.owner));
      } catch (e) {
        promptError = String((e as Error).message).slice(0, 400);
      }

      await importCSV(id, csv.path, {
        text,
        pdf: icp.originalname,
        csv: csv.originalname,
        company: prompts?.company_prompt ?? null,
        title: prompts?.title_prompt ?? null,
        error: promptError,
      });

      res.json({ ok: true, promptError, summary: await summary(id) });
    } finally {
      await cleanup();
    }
  }),
);

app.post(
  '/api/campaigns/:id/generate-prompts',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const { rows } = await pool.query('SELECT icp_text, stage FROM campaigns WHERE id=$1', [id]);
    if (!rows[0]?.icp_text) {
      res.status(400).json({ error: 'Upload the ICP first' });
      return;
    }
    if (rows[0].stage !== 'ready') {
      res.status(409).json({ error: 'Prompts are locked after processing starts' });
      return;
    }

    let prompts: { company_prompt: string; title_prompt: string };
    try {
      prompts = await generatePrompts(rows[0].icp_text, await getWorkspaceProvider(res.locals.owner));
    } catch (error) {
      await pool.query(
        "UPDATE campaigns SET error=$2, updated_at=now() WHERE id=$1 AND stage='ready' AND icp_text=$3",
        [id, String((error as Error).message).slice(0, 400), rows[0].icp_text],
      );
      throw error;
    }
    const saved = await pool.query(
      `UPDATE campaigns
       SET company_prompt=$2, title_prompt=$3, error=NULL, updated_at=now()
       WHERE id=$1 AND stage='ready' AND icp_text=$4`,
      [id, prompts.company_prompt, prompts.title_prompt, rows[0].icp_text],
    );
    if (!saved.rowCount) {
      res.status(409).json({ error: 'Campaign inputs changed during prompt generation' });
      return;
    }
    res.json(prompts);
  }),
);

app.patch(
  '/api/campaigns/:id/prompts',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const company = String(req.body?.company_prompt || '');
    const title = String(req.body?.title_prompt || '');
    if (company.length < 50 || title.length < 50 || company.length > 15_000 || title.length > 15_000) {
      res.status(400).json({ error: 'Each prompt must be 50–15,000 characters' });
      return;
    }
    const result = await pool.query(
      `UPDATE campaigns SET company_prompt=$2, title_prompt=$3, error=NULL, updated_at=now()
       WHERE id=$1 AND stage='ready' RETURNING id`,
      [id, company, title],
    );
    if (!result.rowCount) {
      res.status(409).json({ error: 'Prompts can only be edited before processing' });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  '/api/campaigns/:id/run',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const result = await pool.query(
      `UPDATE campaigns
       SET stage = CASE WHEN stage IN ('paused', 'failed') THEN resume_stage ELSE 'company' END,
           stop_requested = false, error = NULL, updated_at = now()
       WHERE id = $1
         AND stage IN ('ready', 'paused', 'failed')
         AND company_prompt IS NOT NULL
         AND title_prompt IS NOT NULL
       RETURNING id`,
      [id],
    );
    if (!result.rowCount) {
      res.status(409).json({
        error: 'Upload files and save prompts before starting, or pause a running job',
      });
      return;
    }
    launch(id);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/campaigns/:id/stop',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const result = await pool.query(
      `UPDATE campaigns SET stop_requested=true WHERE id=$1 AND stage IN ('company', 'title', 'post') RETURNING id`,
      [id],
    );
    if (!result.rowCount) {
      res.status(409).json({ error: 'No running job' });
      return;
    }
    res.json({ ok: true });
  }),
);

app.post(
  '/api/campaigns/:id/reset',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT stage FROM campaigns WHERE id=$1 FOR UPDATE', [id]);
      if (!rows[0]) {
        res.status(404).json({ error: 'Campaign not found' });
        await client.query('ROLLBACK');
        return;
      }
      if (!['paused', 'failed', 'complete'].includes(rows[0].stage)) {
        res.status(409).json({ error: 'Can only reset paused, failed, or completed campaigns' });
        await client.query('ROLLBACK');
        return;
      }
      await client.query('DELETE FROM company_decisions WHERE campaign_id=$1', [id]);
      await client.query('DELETE FROM title_decisions WHERE campaign_id=$1', [id]);
      await client.query(
        `UPDATE leads
         SET status = 'pending',
             company_reason = NULL,
             title_reason = NULL,
             cleaned_first_name = NULL,
             cleaned_company_name = NULL
         WHERE campaign_id = $1
           AND status NOT IN ('blank_email', 'malformed_email', 'duplicate_email')`,
        [id],
      );
      await client.query(
        `UPDATE campaigns
         SET stage = 'ready', resume_stage = NULL, stop_requested = false, error = NULL, updated_at = now()
         WHERE id = $1`,
        [id],
      );
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }),
);

app.get(
  '/api/campaigns/:id/leads',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const page = Math.min(10_000, Math.max(1, Number(req.query.page) || 1));
    const limit = 50;

    const allowedStatuses = new Set([
      'all',
      'pending',
      'blank_email',
      'malformed_email',
      'duplicate_email',
      'company_fit',
      'company_no_fit',
      'title_fit',
      'title_no_fit',
      'personal_email',
      'domain_mismatch',
      'qualified',
    ]);
    const statusFilter = String(req.query.status || 'all');
    if (!allowedStatuses.has(statusFilter)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }

    const companyFitFilter = String(req.query.companyFit || 'all');
    const titleFitFilter = String(req.query.titleFit || 'all');
    if (!['all', 'fit', 'no_fit', 'pending'].includes(companyFitFilter)) {
      res.status(400).json({ error: 'Invalid companyFit filter' });
      return;
    }
    if (!['all', 'fit', 'no_fit', 'pending'].includes(titleFitFilter)) {
      res.status(400).json({ error: 'Invalid titleFit filter' });
      return;
    }

    const search = String(req.query.q || '').trim().slice(0, 120);

    const clauses = ['campaign_id = $1'];
    const args: unknown[] = [id];

    if (statusFilter !== 'all') {
      args.push(statusFilter);
      clauses.push(`status = $${args.length}`);
    }

    if (companyFitFilter === 'fit') {
      clauses.push(
        `status IN ('company_fit','title_fit','title_no_fit','qualified','personal_email','domain_mismatch')`,
      );
    } else if (companyFitFilter === 'no_fit') {
      clauses.push(`status = 'company_no_fit'`);
    } else if (companyFitFilter === 'pending') {
      clauses.push(`status IN ('pending','blank_email','malformed_email','duplicate_email')`);
    }

    if (titleFitFilter === 'fit') {
      clauses.push(`status IN ('title_fit','qualified','personal_email','domain_mismatch')`);
    } else if (titleFitFilter === 'no_fit') {
      clauses.push(`status = 'title_no_fit'`);
    } else if (titleFitFilter === 'pending') {
      clauses.push(
        `status NOT IN ('title_fit','title_no_fit','qualified','personal_email','domain_mismatch')`,
      );
    }

    if (search) {
      args.push(`%${search}%`);
      const idx = args.length;
      clauses.push(
        `(email ILIKE $${idx} OR first_name ILIKE $${idx} OR cleaned_first_name ILIKE $${idx} OR company_name ILIKE $${idx} OR cleaned_company_name ILIKE $${idx} OR job_title ILIKE $${idx})`,
      );
    }

    const whereClause = clauses.join(' AND ');
    const [data, count] = await Promise.all([
      pool.query(
        `SELECT id, row_number, email, first_name, last_name, cleaned_first_name,
                company_name, cleaned_company_name, company_domain, industry,
                employee_count, location, job_title, status, company_reason, title_reason
         FROM leads
         WHERE ${whereClause}
         ORDER BY id
         LIMIT ${limit} OFFSET ${limit * (page - 1)}`,
        args,
      ),
      pool.query(`SELECT count(*)::int AS total FROM leads WHERE ${whereClause}`, args),
    ]);

    res.json({
      rows: data.rows,
      total: count.rows[0].total,
      page,
      pages: Math.ceil(count.rows[0].total / limit),
    });
  }),
);

app.get(
  '/api/campaigns/:id/errors',
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT row_number, message FROM import_errors WHERE campaign_id=$1 ORDER BY id LIMIT 200',
      [campaignIdParam(req)],
    );
    res.json(rows);
  }),
);

function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const normalizeHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

app.get(
  '/api/campaigns/:id/export',
  asyncRoute(async (req, res) => {
    const id = campaignIdParam(req);
    const c = await pool.query('SELECT stage, source_columns FROM campaigns WHERE id=$1', [id]);
    if (c.rows[0]?.stage !== 'complete') {
      res.status(409).json({ error: 'Export is available after processing completes' });
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="qualified-${id}.csv"`);

    const columns: string[] = [...(c.rows[0].source_columns || [])];
    if (!columns.length) {
      columns.push('Email', 'First Name', 'Company Name', 'Title');
    }
    for (const extraCol of ['Company Fit', 'Title Fit', 'Company Fit Reason', 'Title Fit Reason']) {
      if (!columns.includes(extraCol)) {
        columns.push(extraCol);
      }
    }

    res.write('\ufeff' + columns.map(csvCell).join(',') + '\r\n');

    let lastId = 0;
    while (!res.destroyed) {
      const { rows } = await pool.query(
        `SELECT id, email, cleaned_first_name, cleaned_company_name, company_reason, title_reason, extra
         FROM leads
         WHERE campaign_id=$1 AND status='qualified' AND id>$2
         ORDER BY id
         LIMIT 250`,
        [id, lastId],
      );
      if (!rows.length) break;

      for (const r of rows) {
        lastId = r.id;
        const values = columns.map((col) => {
          if (col === 'Company Fit' || col === 'Title Fit') return 'fit';
          if (col === 'Company Fit Reason') return r.company_reason;
          if (col === 'Title Fit Reason') return r.title_reason;
          const norm = normalizeHeader(col);
          if (norm === 'firstname') return r.cleaned_first_name;
          if (['companyname', 'companynameforemails', 'organization', 'company'].includes(norm)) {
            return r.cleaned_company_name;
          }
          return r.extra[col] ?? '';
        });
        const line = values.map(csvCell).join(',') + '\r\n';
        if (!res.write(line)) {
          await once(res, 'drain');
        }
      }
    }

    res.end();
  }),
);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(join(process.cwd(), 'dist')));
app.get('*', (_req, res) => res.sendFile(join(process.cwd(), 'dist', 'index.html')));

app.use(
  (err: Error & { status?: number; code?: string; retryable?: boolean; retryAfterSeconds?: number }, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    if (!res.headersSent) {
      if (err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds));
      res
        .status(err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500))
        .json({ error: err.message || 'Unexpected error', code: err.code, retryable: err.retryable });
    }
  },
);

await migrate();
await recoverJobs();

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`Lead list server on port ${port}`);
});
