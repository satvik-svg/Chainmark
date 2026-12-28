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
* **Public Trust Centre Importer:** Pull structured certifications, data residency regions, sub processor disclosures, and AI training posture from public vendor trust pages with SSRF protection.
* **Cited AI Mapping:** Indexes clean documents into PostgreSQL (`pgvector`) and populates the client's private answer layer with verbatim quotes, page numbers, and sentence scoped date extraction for past events and certificate expiries.
* **AI Executive Summary and Review Findings:** Generates structured gap analyses, contradiction summaries, and analyst feedback tracking controlled by an organisation level AI toggle.

### 4. Live Outside In Domain Scanner and Contradiction Detection
* **Pure Go Scanner:** Inspects TLS certificate validity and expiry, HTTP security headers (HSTS, CSP, frame and content type protections), DNS email authentication (SPF, DMARC, CAA), and exposed administrative ports with SSRF guards blocking private and loopback ranges.
* **Automatic Contradiction Flags:** Cross checks live scan results against questionnaire answers and surfaces contradictions automatically (for example, when a supplier claims DMARC enforcement while live DNS records show none).
* **Public Quick Scan:** Available directly on the landing page with rate limiting for instant domain checks.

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
* **Slack, Jira, and Webhooks:** Configure SSRF validated Slack alerts, Jira issue creation with secret authenticated inbound webhooks, and HMAC SHA256 signed outbound procurement webhooks.
* **Authentication and RBAC:** Argon2id password hashing, HTTP only cookie sessions (`cm_session`), per email login rate limiting, TOTP MFA setup and verification, multi organisation switching, scoped API keys, and enforced team roles (`owner`, `admin`, `analyst`, `viewer`).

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
| Backend API | Go 1.24, Chi Router, pgx v5, Argon2id, AES 256 GCM, TOTP |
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
* Go 1.24 or newer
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
ALLOWED_ORIGINS="http://localhost:3000"

# Optional external services
REDIS_URL=""
CLAMD_ADDR=""
ANTHROPIC_API_KEY=""
RESEND_API_KEY=""
EMAIL_FROM="alerts@yourdomain.com"
```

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
