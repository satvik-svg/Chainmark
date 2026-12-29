<p align="left">
  <img src="assets/icon.svg" width="56" height="56" alt="Chainmark">
</p>

# Chainmark

Chainmark is a supply chain security and third party vendor assurance platform. It combines a shared supplier network, private client risk workspaces, automated evidence mapping, live outside in domain scanning, and multi tier dependency mapping in a single application.

Live Web Application: https://chainmark-web.vercel.app
Live API Service: https://chainmark-api.vercel.app

## What Chainmark Does

Organisations that rely on external software and service providers typically assess vendor security through repetitive spreadsheets and email threads. Chainmark replaces that workflow with a structured assurance ledger:

1. Suppliers maintain one standardized security profile and reuse it across every connected client.
2. Clients evaluate suppliers against their own custom compliance policies without waiting months for manual replies.
3. Private client evidence, notes, risk scores, and executive approvals remain strictly isolated from the supplier and from all other organisations.
4. Live outside in domain checks cross verify self reported controls to catch contradictions automatically.

## Core Capabilities

### 1. Dual Sided Onboarding and Two Layer Privacy
* **Private Vendor Pages:** Add any vendor silently inside your own workspace with zero emails sent to the vendor. Upload reports, scan public domains, and grade compliance immediately.
* **Verified Network Invites:** Invite suppliers into the shared network with email based matching, invite cooldown protection, and explicit supplier approval, decline, or block controls.
* **Strict Data Isolation:** Official supplier profiles live in a shared layer owned by the supplier. Every client's uploaded PDFs, AI mapped answers, policy thresholds, risk scores, and internal notes stay private to that client organisation.
* **Duplicate Cleanup:** Human confirmed merge requests allow duplicate supplier records to be consolidated cleanly.

### 2. Standardized Security Framework and Client Policies
* **34 Core Controls Across 14 Domains:** Covers governance, certifications (ISO 27001, SOC 2, Cyber Essentials), workforce security, identity and access, application security, network and encryption, physical security, resilience, sub processors, privacy, and AI governance.
* **Smart Scoping and Product Overrides:** Scoping questions automatically mark irrelevant controls out of scope. Multi product vendors can maintain a company level baseline with product specific overrides.
* **Custom Client Policies:** Define strict or lightweight policies with validated numeric and date thresholds. The deterministic Go scoring engine grades the same supplier differently for each client based on that client's policy.
* **Custom Private Questions:** Attach organisation specific questions alongside the core framework for individual vendor connections.

### 3. Document Vault, Trust Centre Importer, and AI Mapping
* **Evidence Upload and Malware Screening:** Upload PDF, text, or Markdown compliance documents with byte level signature screening (EICAR detection plus optional ClamAV streaming), HTML/SVG rejection, expiry tracking, and raw file downloads.
* **Public Trust Centre Importer:** Pull structured certifications, data residency regions, sub processor disclosures, and AI training posture from public vendor trust pages. Only the vendor itself, or the client that owns a private vendor record, can run an import. Fetches go through an SSRF safe client that re-checks every resolved address and every redirect.
* **Cited Evidence Mapping:** Indexes clean documents into PostgreSQL (`pgvector`) and fills the client's private answer layer with suggested answers backed by verbatim quotes, page numbers, and sentence scoped date extraction for past events and certificate expiries. Matching is keyword and rule based today; every suggestion is marked unverified until an analyst confirms it.
* **Executive Summary and Review Findings:** Generates structured gap analyses and contradiction summaries from the mapped answers, with analyst feedback tracking, controlled by an organisation level AI toggle.

### 4. Live Outside In Domain Scanner and Contradiction Detection
* **Pure Go Scanner:** Inspects TLS certificate validity and expiry, HTTP security headers (HSTS, CSP, frame and content type protections), DNS email authentication (SPF, DMARC, CAA), and exposed administrative ports with SSRF guards blocking private and loopback ranges.
* **Automatic Contradiction Flags:** Cross checks live scan results against questionnaire answers and surfaces contradictions automatically (for example, when a supplier claims DMARC enforcement while live DNS records show none).
* **Public Quick Scan:** Available directly on the landing page with rate limiting for instant domain checks.
* **Scheduled Re-scans:** Assets are scanned on demand, and any asset not scanned for 7 days is re-scanned automatically: hourly by the Asynq worker when Redis is configured, or by calling `/api/v1/internal/cron/scan-assets` with `Authorization: Bearer $CRON_SECRET` (for example from Vercel Cron) in serverless mode.

### 5. Daily Assurance Workflows and Executive Approvals
* **Action Centre:** Unified inbox showing open remediations, incoming network requests, org scoped emerging threats, pending merge requests, and documents expiring within 30 days.
* **Two Sided Discussions and Remediations:** Threaded discussions on vendor connections plus full remediation tracking (`open`, `in_progress`, `submitted`, `verified`, `closed`). Suppliers mark fixes in progress and submit them; clients verify closure only after submission.
* **Risk Register:** Log vendor or general risks with a 5x5 Likelihood and Impact matrix, automatic scoring, ownership, and status history.
* **No Login Executive Approval Links:** Generate single use tokenized URLs (`/p/approval/[token]`) so business executives can review open risks and record a permanent Approve or Reject decision without creating an account.

### 6. Multi Hop Supply Chain Graph and Emerging Threats
* **Nth Party Dependency Map:** Recursive PostgreSQL graph traversal (`WITH RECURSIVE`) visualizes direct 3rd party vendors alongside 4th and 5th party sub processors using React Flow.
* **Concentration Risk Detection:** Automatically flags shared upstream choke points (such as cloud providers or identity platforms) depended on by multiple suppliers.
* **Org Scoped Emerging Threats:** Publish incident or CVE alerts scoped strictly to your organisation, connected suppliers, and federated sub entities. Suppliers submit one status (`not_affected`, `investigating`, `affected`, `fixed`) visible across their connected clients' live blast radius dashboards.

### 7. Federation, Communities, Insights, and Audit Trail
* **Federated Organisations:** Link subsidiary organisations under a parent group to roll up vendor counts, open risks, and group announcements.
* **Sector Communities and Review Sharing:** Join industry cohorts, share peer observations, and manage explicit review sharing grants.
* **Cross Vendor Insights:** Query any standardized control across all managed suppliers and save reusable filters.
* **Immutable Audit Trail:** Every security relevant mutation is logged to an append only PostgreSQL table protected by a database trigger that blocks updates and deletes, with CSV export neutralized against spreadsheet formula injection.

### 8. Integrations and Security Controls
* **Slack, Jira, and Webhooks:** Configure SSRF validated Slack alerts (webhook URLs are stored encrypted), Jira issue creation with a per organisation inbound webhook secret, and HMAC SHA256 signed outbound procurement webhooks. Integration and webhook settings are admin only.
* **Authentication and RBAC:** Argon2id password hashing, a password policy that rejects common and account derived passwords, HTTP only cookie sessions (`cm_session`), login rate limiting, email verification and password reset links, TOTP MFA enforced at sign in with replay protection, multi organisation switching, and enforced team roles (`owner`, `admin`, `analyst`, `viewer`).
* **API Keys:** Each key carries a role (`admin`, `analyst`, or `viewer`) that can never exceed its creator's, is capped at the creator's current role, and stops working when the creator leaves the organisation. Keys cannot manage keys, MFA, or organisations.
* **Supplier Merges:** Duplicate supplier records merge only with consent from the organisation being merged into (or, for a claimed duplicate, from the duplicate itself). A client's merge moves only that client's own connection.

## Architecture Overview

```text
Browser (Next.js App Router on Vercel)
  |
  |  Same origin proxy (/api/v1/*) + HTTP only session cookie
  v
Go HTTP API (Chi Router on Vercel / Standalone Binary)
  |
  +--> Auth, RBAC, Rate Limiting, Security Headers
  +--> Pure Go Scoring Engine (Two Layer Privacy)
  +--> Pure Go Outside In Scanner (TLS, HTTP, DNS, Ports)
  +--> AI Document Chunking, pgvector Indexing, Date & Citation Mapper
  +--> Optional Asynq Worker (Redis Queues & Scheduled Reminders)
  |
  v
NeonDB (PostgreSQL 18 + pgvector + Append Only Audit Trigger)
```

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, React Flow, Lucide Icons |
| Backend API | Go 1.25+, Chi Router, pgx v5, Argon2id, AES 256 GCM, TOTP |
| Background Jobs | Redis and Asynq (with automatic inline execution fallback in serverless mode) |
| Database | NeonDB (PostgreSQL 18 with `pgvector` extension) |
| Deployment | Vercel (separate frontend and Go serverless API projects) |

## Repository Structure

```text
apps/
  web/                    Next.js frontend application
    src/app/              Landing page, login, dashboard, executive approval page, 404
    src/components/       Brand mark and modular dashboard views
    src/lib/              Cookie based API client and formatting helpers
services/
  backend/                Pure Go backend service
    api/                  Vercel serverless entrypoint
    cmd/api/              Standalone HTTP server entrypoint
    cmd/worker/           Asynq background worker entrypoint
    internal/
      ai/                 Malware signature check, chunking, Trust Centre parser, AI mapper
      audit/              Append only audit logger
      config/             Environment configuration
      crypto/             Argon2id, AES 256 GCM, SHA 256, token generation
      db/                 Connection pool and SQL migrations
      integrations/       Slack, Jira, email, and signed webhook delivery
      jobs/               Asynq task dispatcher
      scanner/            SSRF safe TLS, HTTP headers, DNS, and port scanner
      scoring/            Deterministic compliance and contradiction engine
      server/             Router, RBAC middleware, and domain HTTP handlers
infra/                    Docker Compose (Postgres, Redis, ClamAV) and backend Dockerfile
packages/contracts/       OpenAPI specification
implementation/           Architecture docs, roadmap tracker, and Excalidraw diagram
assets/                   Brand SVG icon
```

## Local Development

### Prerequisites
* Go 1.25 or newer (the Docker image builds with Go 1.26)
* Node.js 20 or newer with `pnpm`
* PostgreSQL 16+ with `pgvector` (or a NeonDB connection string)
* Optional: Docker for local Postgres, Redis, and ClamAV via `infra/docker-compose.yml`

### Environment Variables

Create `.env.local` at the repository root (never commit real secrets):

```bash
DATABASE_URL="postgres://..."
DATABASE_URL_UNPOOLED="postgres://..."
APP_ENCRYPTION_KEY="<64-hex-char-aes-256-key>"
SESSION_SECRET="<64-hex-char-secret>"
APP_URL="http://localhost:3000"
# Origins allowed to call the API directly with credentials. The web app proxies
# /api/v1 same-origin, so list only origins that call the API host itself.
ALLOWED_ORIGINS="http://localhost:3000"

# Optional external services
REDIS_URL=""
CLAMD_ADDR=""
ANTHROPIC_API_KEY=""
# Needed to deliver verification, password reset, and invite emails. Without it
# the links are written to the API log instead.
RESEND_API_KEY=""
EMAIL_FROM="alerts@yourdomain.com"
# Enables /api/v1/internal/cron/{scan-assets,daily-reminders,stuck-watchdog}.
CRON_SECRET=""
```

### Database Migrations

There is no migration runner. Apply the files in `services/backend/internal/db/migrations` in order with `psql`; each is safe to re-run:

```bash
for f in services/backend/internal/db/migrations/*.sql; do psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f "$f"; done
```

`004_security_hardening.sql` must be applied before deploying the matching backend. It signs out sessions that never completed MFA and gives existing API keys their creator's role.

### Run Backend API

```bash
cd services/backend
go run ./cmd/api
```

### Run Frontend Web App

```bash
cd apps/web
pnpm install
BACKEND_API_URL=http://127.0.0.1:8080 pnpm dev
```

Open `http://localhost:3000` in your browser.

### Run Tests

```bash
cd services/backend
go test ./...                                        # unit tests
TEST_DATABASE_URL="postgres://..." go test ./...     # plus PostgreSQL integration and security regression tests
```

Point `TEST_DATABASE_URL` at a disposable database with all migrations applied, never at production.

## Current Limitations

* SSO configuration can be saved, but SAML and OIDC sign in are not implemented yet.
* Documents are stored in PostgreSQL; the R2 settings are not wired up.
* Rate limits are kept in memory per instance, so serverless deployments enforce them per instance only.
