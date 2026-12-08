# Roister — Lead List Qualification

A scalable, full-stack campaign workspace for qualifying B2B prospect lists against an uploaded Ideal Customer Profile (ICP) PDF. Built with TypeScript, React, Node.js/Express, PostgreSQL (Neon), and an OpenAI-compatible chat model API.

## Pipeline Overview

1. **Create a Campaign** — Name a campaign and upload a leads `.csv` and text-based ICP `.pdf` via drag-and-drop.
2. **Streamed Import & Preprocessing** — CSV rows stream directly from disk into PostgreSQL in 500-row batched transactions. Blank, malformed, and duplicate (case-normalized) emails receive distinct drop statuses; malformed CSV records are logged (up to 200 examples + exact total count) without interrupting valid rows.
3. **Auto-Generated Editable Prompts** — Extracts text from the ICP PDF and generates independent **Company-Fit** and **Title-Fit** prompts. Both prompts can be reviewed, copied, edited, or regenerated before processing starts.
4. **Two-Stage LLM Scoring** —
   - **Company Fit**: Evaluates unique companies (`company_key`) using company description, industry, tags, products/services, headcount/size, revenue/funding, and location.
   - **Title Fit**: Evaluates unique job titles (`title_key`) **only** for leads whose company passed Company Fit.
5. **Post-Fit Data Checks & Name Cleaning** —
   - Drops personal mailbox providers (`gmail.com`, `yahoo.com`, `outlook.com`, `icloud.com`, `protonmail.com`, etc.) unless the company domain matches the provider.
   - Drops email/company domain mismatches while allowing subdomains and common TLD variations (e.g. `pat@acme.io` vs `acme.com`).
   - Normalizes first names (strips honorifics like `Dr.`, `Prof.`, `Mr.`, etc. and symbols; keeps first word if a prefix/symbol was removed and multiple words remain) and company names (strips corporate suffixes and extra headlines).
6. **Inspect, Filter & Export** — View live pipeline progress, pause/resume or reset & re-score, inspect per-lead AI reasoning, filter by Company Fit / Title Fit / Status / search query, and stream-export qualified leads as a CSV.

## Architecture

The React client uploads the CSV and ICP to an Express API. PostgreSQL holds campaign state, lead rows, editable prompts, and classification decisions. A worker in the same Node process reads pending decisions, calls the model, and commits each completed batch. The browser polls campaign progress and can reconnect after a refresh.

### Handling Large Datasets (30,000+ Leads)

- **Streaming CSV Ingestion (`server/import.ts`)**: Uses `csv-parse` over a file stream instead of loading multi-megabyte CSVs into memory, inserting 500 rows per batch in a single ACID transaction.
- **Deduplicated LLM Scoring (`server/worker.ts`)**: Companies are hashed by firmographics (`company_key`) and job titles are normalized (`title_key`). Repeated contacts at the same company or sharing the same job title are scored **once** per campaign and persisted in `company_decisions` and `title_decisions`.
- **Bounded Parallelism & Auto-Bisection (`server/llm.ts`, `server/worker.ts`)**: Uses compact numeric batch keys (`"1".."N"`), configurable concurrent LLM waves (`LLM_CONCURRENCY`, default `3`), and automatic batch bisection if an LLM batch fails validation.
- **Resumable Checkpoints & Advisory Locks**: Every batch commits directly to PostgreSQL. PostgreSQL session advisory locks (`pg_try_advisory_lock`) prevent duplicate workers on the same campaign. Interrupted or paused jobs resume from the last committed batch (`recoverJobs()` on boot).
- **Keyset-Paginated Streaming Export (`server/index.ts`)**: Exports qualified rows in keyset pages of 250 (`WHERE id > $lastId`) with HTTP `drain` backpressure handling and CSV formula-injection escaping.

## Requirements

- **Node.js 22+**
- **PostgreSQL 14+** (Neon PostgreSQL or local Postgres)
- **OpenAI-compatible Chat API key** (`LLM_API_KEY`, e.g., OpenAI, Gemini OpenAI-compatible endpoint, OpenRouter, Groq)

## Local Setup

### 1. Clone and install dependencies

```bash
git clone https://github.com/Jatin2567/roister-lead-qualification.git
cd roister-lead-qualification
npm ci
```

### 2. Configure environment variables

Copy `.env.example` to `.env`:

- **macOS / Linux:**
  ```bash
  cp .env.example .env
  ```
- **Windows PowerShell:**
  ```powershell
  Copy-Item .env.example .env
  ```

Fill in `.env`:

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/leadlist
LLM_API_KEY=your_api_key_here
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=openai/gpt-oss-20b
LLM_CONCURRENCY=1
PORT=3000
MAX_UPLOAD_MB=100
APP_ACCESS_TOKEN=
```

> If you don't have a local PostgreSQL server installed, you can spin one up with Docker:
> ```bash
> docker run --name leadlist-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=leadlist -p 5432:5432 -d postgres:16
> ```

### 3. Run in development

```bash
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Backend API (Express): `http://localhost:3000`
- Database tables and indexes are created automatically on startup (`server/schema.sql`).

### 4. Verify tests, typechecks, and production build

```bash
npm run check
npm test
npm run build
npm start
```

## Acceptance run

See [the review fixes and verification record](docs/verification.md) for the current provider, exact public checks, and external-service limits.


Using the supplied market-research CSV and ICP, the integration run imported 337 records. Preprocessing retained 210, with 114 blank addresses, 6 malformed addresses, and 7 duplicate addresses. The harness checks that the summary and exported CSV agree.

A second local run on PostgreSQL imported, qualified, and exported 30,000 synthetic leads in 23.7 seconds. All rows shared a company and title, so the worker made two scoring requests. Both runs used a controlled model endpoint. Real campaign duration also depends on the number of distinct companies and titles, provider latency, and rate limits.

A repeat 30,000-row controlled run completed in 8.0 seconds. Separate local end-to-end runs used the real Gemini 3.1 Flash-Lite API and isolated PostgreSQL databases. An out-of-profile lead was rejected at company fit. A matching North American market-research firm with 75 employees and a Chief Marketing Officer passed company fit and title fit, and its cleaned contact appeared in the downloaded CSV. The matching run recovered from one provider transport timeout through the retry path. To accommodate the execution environment, these live runs forwarded HTTP requests through a temporary local transport relay.

Model responses are capped at 2,048 output tokens for GPT OSS and 4,096 for other models, and prompt generation requests concise qualification prompts. Browser smoke checks using API fixtures verified the campaign list, campaign creation form, and a 390-pixel viewport with no horizontal overflow or JavaScript page errors. Neon connectivity and its application tables were checked independently through the Neon connector. Public-URL verification is recorded separately in [docs/verification.md](docs/verification.md).

The acceptance harness also processes 120 distinct companies, terminates the application after 60 company decisions have committed, and restarts it. The job completes automatically and the harness verifies that committed company decisions were never requested again. Pause/resume is exercised separately on the supplied CSV. In-flight requests can be repeated after an interruption, while committed decisions are reused.

To reproduce the run, build the application, point `TEST_DATABASE_URL` at a disposable local PostgreSQL database, and run:

```sh
node scripts/acceptance.mjs path/to/roister_market_research_mixed.csv path/to/Roister_ICP_v5_market_research_segment.pdf
```

## Production Deployment

Because the app handles large CSV uploads (up to `MAX_UPLOAD_MB`, e.g. 100 MB) and runs a durable background batch worker, deploy it as a **Node.js web service** (e.g., Render, Railway, or Fly.io) connected to **Neon PostgreSQL**:

1. Create a **Neon PostgreSQL** project and copy the direct connection string (`DATABASE_URL`).
2. Create a Node.js web service (or Docker service using the included `Dockerfile`) with:
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm start`
   - **Environment Variables:** `DATABASE_URL`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_CONCURRENCY=1`, `NODE_ENV=production`
3. Verify `/api/health` reports database liveness, then call `/api/ready` and require HTTP 200 with `providerReady: true`. Complete an upload-to-export run on the public URL; a configured key alone does not establish model availability.

### Model provider configuration

Use all three settings from the same provider. Keep the key in the private environment file or hosting service environment settings.

| Provider | LLM_BASE_URL | LLM_MODEL | LLM_API_KEY |
| --- | --- | --- | --- |
| Groq | https://api.groq.com/openai/v1 | openai/gpt-oss-20b | Groq API key |
| Google AI Studio | https://generativelanguage.googleapis.com/v1beta/openai | gemini-3.1-flash-lite | Gemini API key |
| OpenAI | https://api.openai.com/v1 | gpt-4o-mini | OpenAI API key |

The checked-in environment example and Render Blueprint use Groq. Change both the base URL and model when switching providers.

### Render Blueprint

The included `render.yaml` deploys the Docker image as a free web service. Open https://dashboard.render.com/blueprint/new?repo=https://github.com/Jatin2567/roister-lead-qualification after publishing the source. Supply the private Neon direct connection string and the model key when prompted.

Use the live service URL from Render for submission. Free services can suspend after inactivity, so allow for a cold start during evaluation. PostgreSQL stores completed imports and worker checkpoints. A restart during an unfinished upload requires uploading the files again.

## Provider readiness and recovery

The application checks the deployed model with a small real request when the workspace opens or a user checks Settings. A configured key alone is labelled unverified until a request succeeds. Failed checks appear in the workspace and Settings with a timestamp and a retry control.

- GET /api/health reports database liveness and the latest cached provider result through providerReady and provider. Its ok field reports application/database health.
- GET /api/ready returns HTTP 200 only when the database and current workspace provider are ready; provider failures return HTTP 503. This is a release verification endpoint. Keep Render instance health checks on /api/health so an upstream outage does not prevent access to Settings, exports, or recovery controls.
- GET /api/provider-health performs a real model check with an eight-second deadline. Successful checks are cached for 60 seconds, failures for 15 seconds, and concurrent checks share one request.
- Access errors, missing models, quota/billing limits, upstream outages, and connection failures have separate public diagnostics. Provider response bodies and credentials are excluded from those diagnostics.
- Unusable prompt response schemas enter the same bounded retry loop, with safe errors if all attempts fail. Title scoring treats company fit as already verified and evaluates the job title alone.
- Temporary failures use bounded exponential backoff and respect Retry-After. A requested wait above 30 seconds returns control for a later retry. Access/model errors fail immediately. Imported files and the specific prompt failure stay in PostgreSQL when prompt generation fails, including after refresh. The campaign has direct Provider settings and Retry prompt generation controls. Regenerate from ICP retries prompt generation against the saved inputs. Retry / Resume Processing uses completed batch checkpoints.

Before submitting a deployed version, record its commit, model, verification time, and a small public-URL run. Upload a CSV and ICP, verify generated prompts, process until Completed, download the qualified CSV, and reconcile its row count with the summary. Document provider limits and any unsuccessful steps. A passing liveness endpoint alone leaves provider verification pending.

The acceptance harness simulates upstream 503, 401, and 429 responses, verifies bounded retries and accurate health status, then restores the provider and completes the same imported campaigns without re-uploading.

### Personal provider keys

Settings includes Use my own API key for Groq, Gemini, and OpenAI. Enter a provider, model ID, and key, save it, then check provider availability. Retry prompt generation or resume the existing campaign after the provider becomes available.

Each browser workspace has an independent credential record. Keys are encrypted using AES-256-GCM with a random nonce and the workspace owner as authenticated data. API responses contain only the provider, model, and configured status. The worker resolves the campaign owner's current provider at each scoring wave. Completed decisions are retained when switching providers.

Set PROVIDER_ENCRYPTION_KEY to a securely generated 32-byte base64 value in the server environment and keep it stable across deployments. Generate it once using Node's crypto.randomBytes(32).toString('base64'). Changing it makes existing personal keys unreadable until users re-enter them. Personal key storage requires this setting, while the shared provider continues to work without it. Use shared provider removes that workspace's saved credential.

Provider quotas still apply to personal keys. Batch sizes are configurable through LLM_COMPANY_BATCH_SIZE and LLM_TITLE_BATCH_SIZE. The Groq deployment uses one request per campaign wave with batches of eight companies and twenty titles to accommodate its token limits. Higher-quota deployments can increase these settings within the supported limits.

## API Reference

| Method & Endpoint | Purpose |
| --- | --- |
| GET /api/health | Database liveness and cached shared-provider status |
| GET /api/ready | Deployment readiness; 503 when model verification fails |
| GET /api/provider-health | Probe the current workspace provider |
| GET /api/provider | Personal provider metadata with no key |
| PUT /api/provider | Save an encrypted personal provider key |
| DELETE /api/provider | Return the workspace to the shared provider |
| `GET /api/campaigns` | List campaigns in the current browser workspace |
| `POST /api/campaigns` | Create a new campaign |
| `DELETE /api/campaigns/:id` | Delete an inactive campaign |
| `POST /api/campaigns/:id/upload` | Upload `csv` + `icp` PDF, stream import, and generate prompts |
| `POST /api/campaigns/:id/generate-prompts` | Regenerate prompts from stored ICP text |
| `PATCH /api/campaigns/:id/prompts` | Save edited Company-Fit and Title-Fit prompts |
| `POST /api/campaigns/:id/run` | Start or resume processing |
| `POST /api/campaigns/:id/stop` | Request graceful pause after current batch |
| `POST /api/campaigns/:id/reset` | Reset campaign back to `ready` to re-edit prompts and re-run |
| `GET /api/campaigns/:id` | Campaign details and reconciliation summary |
| `GET /api/campaigns/:id/leads` | Filterable, searchable, paginated lead results (50/page) |
| `GET /api/campaigns/:id/errors` | First 200 skipped malformed CSV rows |
| `GET /api/campaigns/:id/export` | Keyset-streamed CSV export of final qualified leads |
