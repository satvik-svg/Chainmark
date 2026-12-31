<p align="left">
  <img src="assets/icon.svg" width="56" height="56" alt="Chainmark">
</p>

# Chainmark

Chainmark is a supply chain security and third party vendor assurance platform. It combines a shared supplier network, private client risk workspaces, automated evidence mapping, live outside in domain scanning, multi tier dependency mapping, and a dedicated Platform Admin operator console in a single application.

Live Web Application: https://chainmark-web.vercel.app
Live API Service: https://chainmark-api.vercel.app
Platform Admin Console: https://chainmark-web.vercel.app/admin

## What Chainmark Does

Organisations that rely on external software and service providers typically assess vendor security through repetitive spreadsheets and email threads. Chainmark replaces that workflow with a structured assurance ledger:

1. Suppliers maintain one standardized security profile and upload certificates once, reusing them across every connected client.
2. Clients evaluate suppliers against ready made or custom compliance policies without waiting months for manual replies.
3. Private client evidence, notes, risk scores, and executive approvals remain strictly isolated from the supplier and from all other organisations.
4. Live outside in domain checks cross verify self reported controls to catch contradictions automatically.

## Core Capabilities

### 1. Dual Sided Onboarding, Public Trust Profiles, and Two Layer Privacy
* **Private Vendor Records:** Add any vendor silently inside your own workspace with zero emails sent to the vendor (with duplicate name protection). Upload reports, scan public domains, and grade compliance immediately.
* **Upgrade Private Record to Live Network:** Invite a private vendor record to take over its live Chainmark profile on the same connection, preserving existing evidence, risks, and review history in one place.
* **Verified Network Invites and Vendor Directory:** Discover listed suppliers, send verified network invites with cooldown protection, and manage explicit supplier approval, decline, or block decisions.
* **Public Shareable Trust Profile (No Login):** Listed and unlisted vendors can copy a public URL (`/p/trust/[slug]`) showing their security profile coverage, external TLS grade, key attested controls, and product list without requiring buyers to sign in.
* **Strict Data Isolation:** Official supplier profiles live in a shared layer owned by the supplier. Every client's uploaded PDFs, mapped answers, policy thresholds, risk scores, and internal notes stay private to that client organisation.
* **Duplicate Cleanup:** Human confirmed merge requests allow duplicate supplier records to be consolidated cleanly.

### 2. Standardized Security Framework, Product Inheritance, and Client Policies
* **34 Core Controls Across 14 Domains:** Covers governance, certifications (ISO 27001, SOC 2, Cyber Essentials), workforce security, identity and access, application security, network and encryption, physical security, resilience, sub processors, privacy, and AI governance.
* **Smart Scoping and Multi Product Inheritance:** Scoping questions automatically mark irrelevant controls out of scope. Multi product vendors maintain one company wide master profile, and every added product automatically inherits all company answers while overriding only product specific differences.
* **Ready Made Policy Templates and Custom Policies:** Start in one click from ISO 27001 Baseline, SOC 2 Type II Ready, or NIST CSF Essential templates, or build custom policies with validated numeric and date thresholds. The deterministic Go scoring engine grades the same supplier differently for each client based on that client's policy.
* **Custom Private Questions with Bulk Import:** Attach organisation specific Yes/No questions per vendor, created individually or imported in bulk from CSV, JSON, or TXT files in Settings.

### 3. Document Vault, Vendor Proofs, Trust Centre Importer, and AI Mapping
* **Vendor Evidence Uploads (Upload Once, Share Everywhere):** Vendors upload ISO 27001, SOC 2, pen test, policy, and insurance PDFs directly inside their Security profile. Approved clients automatically view and download those proofs read only.
* **Client Private Evidence and Malware Screening:** Upload PDF, text, CSV, or Markdown compliance documents with byte level signature screening (EICAR detection plus optional ClamAV streaming), HTML/SVG rejection, category validation, expiry tracking, and extracted text downloads.
* **Public Trust Centre Importer:** Pull structured certifications, data residency regions, sub processor disclosures, and AI training posture from public vendor trust pages through an SSRF safe client that validates every resolved IP and redirect.
* **Cited Evidence Mapping and Review Findings:** Indexes clean documents into PostgreSQL (`pgvector`) and populates the client's private answer layer with suggested citations requiring analyst review. Controlled by a platform admin enforceable AI feature flag per organisation.

### 4. Live Outside In Domain Scanner and Contradiction Detection
* **Pure Go Scanner:** Inspects TLS certificate validity and expiry, HTTP security headers (HSTS, CSP, frame and content type protections), DNS email authentication (SPF, DMARC, CAA), and exposed administrative ports with SSRF guards blocking private and loopback ranges.
* **Automatic Contradiction Flags:** Cross checks live scan results against both self reported answers and analyst Pass overrides, flagging contradictions automatically when external scans disagree.
* **Public Quick Scan and Scheduled Re-scans:** Instant rate limited quick scan on the landing page, plus automatic weekly re-scans via the Asynq worker or `/api/v1/internal/cron/scan-assets` with `Authorization: Bearer $CRON_SECRET`.

### 5. Multi Stage Reviews, Daily Assurance Workflows, and Executive Approvals
* **Domain Grouped Report Card:** Filter controls by status (`All`, `Failing`, `Compliant`, `Not scored`, `Contradictions`), search by keyword, inspect collapsible evidence citations, and record Pass or Fail decisions with active segmented controls.
* **Multi Stage Reviews and Re-Review Dates:** Track review stages (`In review`, `Reviewed`, `Approved`, `Rejected`), schedule `next_review_due_at` dates, and maintain a formal review history per connection.
* **Action Centre and Live Notification Bell:** Unified inbox and real time in app notification bell covering open remediations, incoming network requests, global and private emerging threats, pending merge requests, and documents expiring within 30 days.
* **Two Sided Discussions and Remediations:** Threaded discussions on vendor connections plus full remediation tracking (`open`, `in_progress`, `submitted`, `verified`, `closed`).
* **Risk Register:** Log vendor or general risks with a 5x5 Likelihood and Impact matrix, automatic scoring, ownership, idempotent submission, and status history.
* **No Login Executive Approval Links:** Generate single use tokenized URLs (`/p/approval/[token]`) so business executives can review open risks and record a permanent Approve or Reject decision without creating an account.

### 6. Multi Hop Supply Chain Graph and Emerging Threats
* **Nth Party Dependency Map:** Recursive PostgreSQL graph traversal (`WITH RECURSIVE`) visualizes direct 3rd party vendors alongside 4th and 5th party sub processors using React Flow in both light and dark mode.
* **Concentration Risk Detection:** Automatically flags shared upstream choke points depended on by multiple suppliers.
* **Global and Private Emerging Threats:** Platform Admins publish verified global CVE or outage advisories across the entire network (triggering bell notifications for every organisation). Clients can also send rate limited private incident checks to their own connected vendors. Suppliers submit one status (`not_affected`, `investigating`, `affected`, `fixed`) visible across connected clients' live blast radius dashboards.

### 7. Federation, Communities, Insights, Reports, and Audit Trail
* **Federated Organisations:** Link subsidiary organisations under a parent group in Settings to roll up vendor counts and open risks, and to send one notice to all of them. Everyone in a subsidiary gets a notification that opens the notice. Owners and admins can remove a subsidiary, which keeps its people and data.
* **Sector Communities and Peer Review Sharing:** Join or leave industry cohorts, share peer security warnings, and ask fellow members how they rated a vendor you both use (`/api/v1/review-sharing/grants`). Each company decides whether to share its result, notes, and open risks, and can stop at any time. Vendor answers and files are never shared.
* **Cross Vendor Insights and PDF / CSV Export:** Query any standardized control across all managed suppliers, save reusable filters, export a print formatted executive PDF report, and download CSV audit logs neutralized against formula injection.
* **Immutable Audit Trail:** Every security relevant mutation is logged to an append only PostgreSQL table protected by a database trigger that blocks updates and deletes.

### 8. Platform Admin Operator Console (`/admin`)
* **Dedicated Operator Portal:** Separate admin console for platform operators with automatic login routing, mobile drawer navigation, and confirmation dialogs for all high impact actions.
* **Network Governance:** Publish or remove global threat advisories, search organisations, toggle verified client status, enforce per organisation AI access (org owners cannot re enable AI once disabled by platform administration), manage platform admins with primary admin lockout protection, and inspect the cross platform audit log with target details.

### 9. Integrations and Security Controls
* **1 Click Slack OAuth and Webhook Alerts:** Connect Slack with one click via OAuth 2.0 (or manual HTTPS webhook URL), send test alerts, and receive Block Kit alerts with direct Chainmark links for new risks, vendor approvals/rejections, executive approvals, discussion replies, remediation updates, and `threat.affected` events with automatic retry backoff.
* **1 Click Jira OAuth and Two Way Sync:** Connect Jira Cloud via OAuth 2.0 (or HTTPS API token), push remediations with vendor context, priority, due date, and duplicate ticket prevention, and sync Jira status transitions (`In Progress`, `Done`, `Resolved`, `Closed`) back into Chainmark with automatic discussion notes and audit log entries.
* **Signed Procurement Webhooks:** Deliver HMAC SHA256 signed JSON events (`vendor.approved`, `vendor.rejected`, `risk.opened`, `cert.expired`, `threat.affected`) with SSRF validation and automatic retry backoff.
* **Authentication and RBAC:** Argon2id password hashing, HTTP only cookie sessions (`cm_session`), login rate limiting, email verification and password reset links, TOTP MFA with replay protection, multi organisation switching, role scoped API keys, and enforced team roles (`owner`, `admin`, `analyst`, `viewer`).

## Architecture Overview

```text
Browser (Next.js App Router on Vercel)
  |
  |  Same origin proxy (/api/v1/*) + HTTP only session cookie
  v
Go HTTP API (Chi Router on Vercel / Standalone Binary)
  |
  +--> Auth, RBAC, Platform Admin Guard, Rate Limiting, Security Headers
  +--> Pure Go Scoring Engine (Two Layer Privacy + Product Inheritance)
  +--> Pure Go Outside In Scanner (TLS, HTTP, DNS, Ports)
  +--> AI Document Chunking, pgvector Indexing, Date & Citation Mapper
  +--> Integrations (1 Click Slack/Jira OAuth, Two Way Jira Sync, Signed Webhooks)
  +--> Optional Asynq Worker (Redis Queues & Scheduled Reminders)
  |
  v
NeonDB (PostgreSQL 18 + pgvector + Activity Notification & Append Only Audit Triggers)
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
    src/app/              Landing page, login, dashboard, admin console, public trust & approval pages
    src/components/       Brand mark, skeletons, tooltips, and modular dashboard views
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
      db/                 Connection pool and SQL migrations (001 through 008)
      integrations/       Slack Block Kit, Jira v3, email, and signed webhook delivery
      jobs/               Asynq task dispatcher
      scanner/            SSRF safe TLS, HTTP headers, DNS, and port scanner
      scoring/            Deterministic compliance and contradiction engine
      server/             Router, RBAC middleware, OAuth, public trust, admin, and domain handlers
infra/                    Docker Compose (Postgres, Redis, ClamAV) and backend Dockerfile
packages/contracts/       OpenAPI specification
implementation/           Architecture docs, roadmap tracker, and Excalidraw diagram
assets/                   Brand SVG icon
```

## Local Development

### Prerequisites
* Go 1.25 or newer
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

# Platform Admin (optional env fallback in addition to DB is_platform_admin)
PLATFORM_ADMIN_EMAILS="admin@chainmark.io"

# 1 Click OAuth Integrations (optional)
SLACK_CLIENT_ID=""
SLACK_CLIENT_SECRET=""
JIRA_CLIENT_ID=""
JIRA_CLIENT_SECRET=""

# Optional external services
REDIS_URL=""
CLAMD_ADDR=""
ANTHROPIC_API_KEY=""
RESEND_API_KEY=""
EMAIL_FROM="alerts@yourdomain.com"
CRON_SECRET=""
```

### Database Migrations

Apply the files in `services/backend/internal/db/migrations` (`001` through `008`) in order with `psql`; each is safe to re run:

```bash
for f in services/backend/internal/db/migrations/*.sql; do psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f "$f"; done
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

### Run Tests

```bash
cd services/backend
go test ./...                                        # unit tests
TEST_DATABASE_URL="postgres://..." go test ./...     # plus PostgreSQL integration and security regression tests
```

Point `TEST_DATABASE_URL` at a disposable database with all migrations applied, never at production.

## Current Limitations

* SSO configuration can be saved, but SAML and OIDC sign in are not implemented yet.
* Documents are stored in PostgreSQL; external object storage is not wired up.
* Rate limits are kept in memory per instance, so serverless deployments enforce them per instance only.
