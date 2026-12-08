# Review fixes and verification

## Review feedback coverage

| Feedback | Implemented behavior | Verification |
| --- | --- | --- |
| AI provider unavailable in the hosted app | Real model probe on workspace startup and in Settings; independent database liveness and provider readiness | Groq authenticated and completed real hosted campaigns on 8 December 2026; fault injection covers unavailable and denied providers |
| Verify credentials, model access and limits | Probe uses the configured key, endpoint and model; failures distinguish missing key, denied access, missing model, quota and upstream errors | Unit tests exercise error categories; integration checks 401, 429 and 503 |
| Clear provider failures | Workspace warning, timestamped status, persistent campaign error and direct provider-settings control | Prompt failure remains present on a fresh campaign detail request |
| Safe retry | Retry prompt generation from stored ICP; resume scoring from saved company/title decisions; bounded transient retries and Retry-After handling | Same imported campaigns recover after fault removal; long-wait 429 returns control promptly |
| Surface configuration problems early | GET /api/ready returns 503 for provider failure; GET /api/health keeps database/application liveness separate | Integration asserts failure and subsequent successful readiness |
| Small public end-to-end run | Upload CSV and original ICP, review generated prompts, process, inspect results and download CSV | Two successful public runs on deployed commit 2939a1a, described below |
| Document limitations | Explicit provider quotas, cache windows, cold starts and load-test scope | See limits below |

## Public verification completed on 8 December 2026

- URL: https://roister-lead-qualification-jatin.onrender.com/
- Source: 2939a1adbecc89b072eb17076e3f6102982b9d56.
- Render deploy: dep-dcc3je7lot8c73a9k7b0, live at 17:09:50 UTC (22:39:50 IST).
- Provider: Groq, openai/gpt-oss-20b.
- An actual Groq model-list request and JSON completion succeeded before the provider was selected. The available list included GPT OSS 20B and 120B.

### Shared-provider recovery

1. Opened an existing campaign whose prompt generation had failed against Gemini.
2. Verified the shared Groq provider from the public application.
3. Regenerated prompts using the already stored ICP, without uploading the files again.
4. Ran company fit, title fit and final cleaning to Completed.
5. Downloaded the qualified CSV and verified that its one qualified row matched the summary.

### Personal-key path

1. Opened Settings and saved the approved Groq key for this browser workspace.
2. Confirmed Personal provider and a successful model verification. The key field was empty after saving.
3. Created "Personal key - public end-to-end verification" with one synthetic matching lead and the supplied market-research ICP PDF.
4. Reviewed generated prompts, saved and started processing, and observed Completed with one company fit, one title fit and one final qualified lead.
5. Downloaded the CSV and checked the cleaned contact: Jane at Focus Insights. CSV row count and summary both equalled one.
6. Reopened Settings and confirmed the personal-provider configuration persisted. An independent database check confirmed encrypted credential storage.

These are real hosted API/model runs. The synthetic positive fixture establishes a working flow; it is not an accuracy benchmark or a guarantee for every future dataset.

## Current reliability and UI update

The deployed release adds persistent prompt errors, direct recovery controls, /api/ready, separated Settings sections, keyboard focus management, responsive headings, truthful provider status, expiring success notices, and explicit result-loading failures with retry. Stale result requests are cancelled when the query changes.

Local verification for this update passed:

- TypeScript checks for server and web, production build, and all 10 unit tests.
- Supplied CSV: 337 parsed, 210 retained after preprocessing; 114 blank, 6 malformed and 7 duplicate emails. Summary/export reconciliation and pause/resume passed.
- Controlled 503, 401, 429 and malformed HTTP-200 responses: safe public diagnostics, bounded retries, retained imports and persistent prompt errors; successful prompt retry cleared the saved failure and restored readiness.
- Restart after 60 committed company decisions: automatic recovery completed without requesting those decisions again.
- Personal-key encryption, workspace isolation, persistence, tampered-owner rejection and removal.
- 30,000 synthetic repeated-company/title rows imported, qualified and exported in 16.6 seconds with two scoring requests in the latest run. The model endpoint was controlled locally.

Public audit of e102269 (Render deploy dep-dcc4ac59fdbs739dcnu0, live 17:58:32 UTC / 23:28:32 IST) confirmed the redesigned Settings, personal-provider metadata, keyboard Escape dismissal with focus restoration, and no document overflow at an actual 390 CSS-pixel viewport. A new anonymous readiness request returned HTTP 200 with providerReady=true. Upload and campaign-detail layouts were inspected on the public URL.

The three-row public fixture initially received unusable generated prompts. The saved error and direct retry worked without re-uploading. Qualification then produced zero qualified leads instead of the expected two: the title audit said company segment and department were missing, although company fit had already passed. This audit is a failed semantic check, not a passing end-to-end result.

A follow-up fix validates prompt field types and lengths inside the existing bounded retry loop. Generated prompts explicitly preserve listed primary/secondary roles and unknown buying signals. Title scoring now states that company checks have already passed and uses only title data. A controlled wrong-schema HTTP-200 response recovered automatically in the integration harness. Public end-to-end verification of this follow-up passed on 8 December 2026, as recorded below.

## Final public verification: 0057e25

- Verified application source: 0057e2515c8d3df255e7286dcd89793bc04324d3.
- Render deploy: dep-dcc4grl9fdbs739e1cp0, live at 18:12:28 UTC (23:42:28 IST).
- Campaign: "Final public verification - 0057e25", short ID DC283EE8, created at 23:43:27 IST.
- Actual deployed model: Groq openai/gpt-oss-20b. The browser workspace used its saved personal provider; an independent anonymous /api/ready request verified the shared provider as well.
- Generated prompts were inspected before processing. They retained primary/secondary titles and explicitly scoped title scoring to companies that had already passed company fit. No manual prompt edits were needed.

| Synthetic record | Expected | Observed |
| --- | --- | --- |
| Chief Marketing Officer at a matching 75-person US market-research firm | Qualified | Qualified |
| Sales Manager at the same firm | Qualified (secondary buyer) | Qualified |
| VP of Strategy at the same firm | Qualified (secondary buyer) | Qualified |
| Accountant at the same firm | Title no fit | Title no fit |
| Chief Marketing Officer at a 10-person clothing retailer in India | Company no fit | Company no fit |

The live summary reconciled: 5 imported, 5 after cleaning, 4 company fit, 3 title fit, 1 company no fit, 1 title no fit and 3 final qualified leads. Processing reached Completed. The downloaded CSV was parsed independently: it contained exactly jane@focusinsights.example, sam@focusinsights.example and pat@focusinsights.example. The names were Jane, Sam and Pat, and all three companies were cleaned to Focus Insights.

The public UI audit confirmed a qualified-only filter with three rows, an empty search with zero matches, correct audit reasons for the secondary buyer, Settings section navigation, an empty stored-key input, and Escape dismissal. The 390 CSS-pixel viewport had no document horizontal overflow; the wide results table scrolled within its container. Provider status showed Connected and Verified, last checked at 23:44:52 IST. No browser console errors were captured in this verification session. Recent application logs showed normal startup without runtime errors.

These hosted checks use real model calls and a small synthetic fixture. The supplied-file and 30,000-row checks remain controlled local integration runs, not large real-provider benchmark claims.

## Repeatable release verification steps

1. Record the exact source commit and Render deploy ID. Wait for that deploy to become live.
2. Require HTTP 200 with db=true from /api/health. Require HTTP 200 and providerReady=true from /api/ready, using the workspace access-token header if protection is enabled.
3. Open Settings, check Provider status and verify model availability. Record its timestamp. A present key or a green database check alone is insufficient.
4. Upload a small CSV with known positive and negative cases and the ICP PDF. Review the actual generated criteria, including secondary titles.
5. Process to Completed. Inspect lead audit reasons, confirm the expected positive/negative decisions, and reconcile the qualified CSV with the summary.
6. Check desktop and 390-pixel layouts, settings navigation, keyboard dismissal and a results search that returns no matches.
7. Record any failed step and provider limit. Do not label a release fully verified until these checks pass on its public URL.

## External-service limits

- Groq reported an 8,000-token limit and 1,000-request limit for the verified account during setup. Provider policies and remaining quota can change; these values do not establish permanent capacity. Inspect the provider account for current reset windows and limits.
- The shared deployment uses concurrency 1, company batches of 8 and title batches of 20. Multiple campaigns still share the provider account's limits. Personal keys use their own account capacity and billing.
- Successful probes are cached for up to 60 seconds and failures for 15 seconds. A later scoring failure immediately updates cached provider status. Checks send small real model requests and consume some quota.
- A personal key is tied to an HTTP-only browser workspace cookie. Clearing cookies creates a different workspace. Keys are encrypted on the server and are never returned by API responses.
- Free hosting may sleep. PostgreSQL retains imported rows and completed batch decisions; unfinished uploads must be retried. Cold starts and upstream outages can delay evaluation.
- The 30,000-row load fixture repeats one company and title to measure import, storage and export throughput. It does not establish throughput for 30,000 distinct companies under a free provider quota.
- Provider outages and exhausted quotas remain possible. The application exposes them and preserves recoverable work; it cannot guarantee third-party uptime or a hiring outcome.
