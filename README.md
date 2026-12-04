# Lead List Qualification

A campaign workspace for qualifying lead lists against an uploaded ICP. Built for the roister Full-Stack Engineering Intern assignment.

## What it does

1. Create a campaign and upload a leads CSV and text-based ICP PDF.
2. Stream CSV rows into PostgreSQL. Blank, malformed and duplicate email addresses receive distinct statuses; malformed CSV records are logged without discarding valid records.
3. Generate two editable prompts from the PDF with a chat model API. Review the company and buyer-title criteria before running.
4. Classify unique companies, then unique titles only for leads at companies that passed. Each decision records a reason.
5. Drop public-mailbox addresses and mismatched company/email domains, then clean names.
6. Inspect campaign progress and counts, browse/filter lead results, and export qualified rows as CSV.

The interface follows the provided dashboard, create, progress, prompt, results and summary wireframe. The exact sample data has `Company Employee Count`, `Company Industry`, `Company Description`, `Company Website`, `Company Location` and `Title` fields; the importer maps these explicitly and accepts common alternate headings.

## Architecture

```text
React/Vite UI ── REST API (Express/TypeScript) ── PostgreSQL (Neon)
                              │                         │
                              └── resumable job worker ─┘
                                      │
                              chat model API
```

- **Import:** `csv-parse` streams records from a temporary upload; writes are batched into PostgreSQL in one transaction. Original row fields are retained in `jsonb`, with source column order stored separately for export. PDF text is extracted server-side; scanned PDFs without text receive an explicit error.
- **Processing:** status fields and decision tables act as durable checkpoints. The worker handles 20 unique companies or titles per model request, caches decisions by campaign, and commits each batch before moving to the next stage. Repeated leads from the same company or title reuse the decision. A database advisory lock prevents two server processes from handling the same campaign simultaneously. Stopped or interrupted jobs resume from the saved stage; a failed model request never silently marks a lead qualified.
- **Large lists:** CSV ingestion uses a stream instead of holding the upload in memory. The UI loads 50 leads per page. Export queries qualified rows in keyset pages of 250 and respects HTTP backpressure. Database indexes support campaign and status lookups. The worker deliberately limits model batch size to avoid oversized requests. A 30,000-row list with many unique companies may still take time and incur model API charges; throughput depends on the chosen provider's rate limits.
- **Traceability:** every lead has exactly one status. The summary counts preprocessing failures, company and title decisions, post-fit drops and final leads. Up to 200 malformed-record examples are retained; the total parse-error count is stored separately.

## Requirements

- Node.js 22+
- PostgreSQL 14+ (use a direct Neon connection for the session advisory locks)
- An OpenAI-compatible chat completions API key and model

## Local setup

```bash
npm ci
cp .env.example .env
# Fill DATABASE_URL, LLM_API_KEY, LLM_MODEL and optionally LLM_BASE_URL in .env.
# Create the database specified by DATABASE_URL before starting.
npm run dev
```

On Windows PowerShell use `Copy-Item .env.example .env`. Open `http://localhost:5173`. The server starts on port 3000. The schema is created automatically on startup. `npm run test` exercises the email, domain and name rules; `npm run check` typechecks both applications; `npm run build` builds the production UI and server.

If the model API is unavailable during upload, the CSV and ICP remain saved. Use **Regenerate from ICP** on the Prompts tab when the API is configured. Processing is blocked until both prompts exist.

## Production deployment

1. Create a Neon PostgreSQL database and obtain a connection string.
2. Configure a Node web service with build command `npm ci && npm run build`, start command `npm start`, Node 22+, and environment variables from `.env.example`. Set `DATABASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` as secrets. Bind the public service to the provider's `PORT` environment variable.
3. The Express server serves the built React UI and API from the same origin. Confirm `/api/health` returns `{ "ok": true }` and run an end-to-end CSV/PDF import on the public URL.
4. Keep the service and database active throughout evaluation. For a private installation, set `APP_ACCESS_TOKEN` and enter that value in the UI Settings panel. For an evaluator demo, share the optional workspace token privately and set a provider budget limit; never expose the LLM key in the browser or repository.

`Dockerfile` is supplied for a container host. The service needs a persistent database but no persistent local disk: upload files are processed immediately and deleted from the temp directory.

## API outline

| Endpoint | Purpose |
| --- | --- |
| `POST /api/campaigns` | Create a campaign |
| `POST /api/campaigns/:id/upload` | Upload `csv` and `icp` multipart fields, import, generate prompts |
| `POST /api/campaigns/:id/generate-prompts` | Retry generation from the stored ICP |
| `PATCH /api/campaigns/:id/prompts` | Save edited prompts before processing |
| `POST /api/campaigns/:id/run` | Start or resume |
| `POST /api/campaigns/:id/stop` | Pause after the current batch |
| `GET /api/campaigns/:id` | Campaign state and summary |
| `GET /api/campaigns/:id/leads?status=qualified&page=1` | Paginated results |
| `GET /api/campaigns/:id/errors` | First 200 malformed CSV records |
| `GET /api/campaigns/:id/export` | Export final qualified list |

## Data rules and assumptions

- Emails are normalized to lowercase for duplicate checks. The first valid occurrence is retained.
- Personal mailbox providers listed in the assignment are removed unless the company domain is that provider itself.
- Exact domains, company subdomains, and a limited set of common TLD variations are treated as matches. Ambiguous or missing company domains are dropped, rather than guessed from a company name.
- Name normalization follows the assignment examples; exported rows keep the input columns and replace `First Name`, `Company Name`, `Company Name for Emails`, and `Organization` where present. Company/title fit and reasons are appended.
- Model responses are validated for a decision for every submitted key. Invalid, incomplete, or failed responses put the campaign in a recoverable error state. Results depend on the supplied ICP, edited prompts and model; there is no hard-coded fit list or fabricated success rate.
- An HTTP-only cookie scopes campaigns, lists, and exports to the browser that created them. A public evaluation instance should have a model budget limit or a shared evaluator token. HTTPS is required for the production cookie.

## Known constraints

The current worker runs inside one Node web-service process. A service that scales to zero cannot process while sleeping, and multiple concurrent campaigns share the process and model quota. A dedicated job queue/worker would be the next production step. Text extraction requires a selectable-text ICP PDF; OCR is outside the assignment scope. The importer stores up to 100 MB per file by default (`MAX_UPLOAD_MB`).
