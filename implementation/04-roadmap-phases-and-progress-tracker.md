# 04 — Phased Implementation Roadmap, Timeline & Living Progress Tracker

> **Project:** Chainmark  
> **Plan Created:** 2026-12-27  
> **Last Updated:** 2026-12-28  
> **Current Phase:** `Core Platform Live & QA-Hardened (Optional Enterprise Add-ons Tracked Honestly Below)`  
> **Live Production Web URL:** `https://chainmark-web.vercel.app`  
> **Live Production Go API URL:** `https://chainmark-api.vercel.app`  
> **Live NeonDB Project:** `chainmark` (`calm-mouse-40303131`, region `aws-ap-southeast-1`, PostgreSQL 18 + `pgvector`)

---

## 1. Master Timeline Overview

| Phase | Target Dates | Goal | Status |
| :--- | :--- | :--- | :--- |
| **Phase 0** | `2026-12-27` → `2026-12-30` | Monorepo, Go API + Asynq Worker, Next.js UI, NeonDB + Migrations, Auth/MFA/Multi-Org | `[x] Completed 2026-12-27` |
| **Phase 1** | `2026-12-31` → `2027-01-10` | Dual-Sided Orgs, 2-Layer Privacy, Private vs. Invite Modes, Merge Requests, 7-Type Framework, Smart Scoping, Products, Policies & Scoring | `[x] Completed 2026-12-27` |
| **Phase 2** | `2027-01-11` → `2027-01-21` | **Cold-Start Killer:** R2 + ClamAV Uploads, Trust Centre Importer, `pgvector` Indexing, AI Auto-Fill with Page Citations, AI Evidence Verifier & Review Agent | `[x] Completed 2026-12-27` |
| **Phase 3** | `2027-01-22` → `2027-02-01` | Action Centre, Control Reviews, Discussions, Remediations, Configurable Risk Register, Public Boss Approval Link, Immutable Audit Trail & Resend Reminders | `[x] Completed 2026-12-27` |
| **Phase 4** | `2027-02-02` → `2027-02-12` | Pure Go Outside-In Scanner (TLS/Headers/DNS/Ports) + Contradiction Engine, 4th/Nth-Party Supply Chain Graph (`React Flow`) + Concentration Risk, Emerging Threats | `[x] Completed 2026-12-27` |
| **Phase 5** | `2027-02-13` → `2027-02-24` | Federated Orgs, Communities & Peer Review Sharing, Insights Query Engine & Dashboards, Custom Private Questions, Slack/Teams, 2-Way Jira/Linear, Procurement Webhooks, SAML/OIDC SSO & Prod Deploy | `[x] Completed 2026-12-27` |

---

## 2. Detailed Phase-by-Phase Execution Plan

### Phase 0: Foundation, NeonDB, Redis/Asynq & Auth (`2026-12-27` – `2026-12-30`)
- [x] **0.1 Monorepo & Infra Bootstrap:** `apps/web` (Next.js 16 + Tailwind), `services/backend` (Go `cmd/api`, `cmd/worker`, Vercel `api/index.go`), and `infra/docker-compose.yml`.
- [x] **0.2 NeonDB & Migration Pipeline:** Provisioned `chainmark` NeonDB project (`pgvector` enabled) with SQL migrations.
- [x] **0.3 Redis + Asynq Worker:** Asynq worker & cron scheduler implemented in `cmd/worker` (runs inline in serverless mode when `REDIS_URL` is unset).
- [ ] **0.4 OpenAPI Codegen Pipeline:** Optional future polish (`packages/contracts/openapi.yaml` codegen not wired yet).
- [x] **0.5 Identity, Multi-Org, Team Roles & MFA:** Register/login (`argon2id`), HTTP-only `cm_session` cookie sessions (no `localStorage`), login rate limiting (429), TOTP MFA setup/verify, multi-org switcher, teammate invite + role management (`owner`/`admin`/`analyst`/`viewer`), and scoped API keys. *(Google OAuth intentionally omitted.)*

---

### Phase 1: Core Network Profiles, 2-Layer Privacy, Framework & Policies (`2026-12-31` – `2027-01-10`)
- [x] **1.1 Dual-Sided Orgs & Onboarding Modes:** **Mode A (Silent Private Vendor Page — zero emails)** and **Mode B (Verified Client Network Invite with strict domain/name matching & Approve/Decline/Block)**.
- [x] **1.2 Duplicate Detection & Merge Requests:** Duplicate hints and human-confirmed `merge_requests` workflow.
- [x] **1.3 Seed Standardized Framework:** 11 core domains (`A`–`K`) + 3 add-ons (`XA`–`XC`) seeded with **34 core controls** across all 7 typed control formats (expandable to ~120 controls via migration).
- [x] **1.4 Smart Scoping & Product Overrides:** Scoping logic, vendor `products`, and Company → Product inherit-and-override resolution.
- [x] **1.5 Client Policies & Go Scoring Engine:** Policy CRUD with strict threshold validation, deterministic Go scoring engine, and 2-Layer Privacy Isolation.
- [x] **1.6 Core UI Screens:** Vendor directory (Active / Private / Pending), Vendor Profile editor, Client Policy builder, and Effective Compliance Report Card.

---

### Phase 2: Cold-Start Killer — Documents, Trust Centres & AI Engine (`2027-01-11` – `2027-01-21`)
- [x] **2.1 File Upload & Download Vault:** Document upload with byte-level signature/EICAR check + attachment download (`?raw=1`). *(External ClamAV daemon & Cloudflare R2 optional via env vars.)*
- [x] **2.2 Document Indexing:** Text extraction & chunking stored in NeonDB.
- [x] **2.3 Trust Centre Importer:** SSRF-safe public Trust Centre URL importer.
- [x] **2.4 AI Auto-Fill ("AI Mapping Runs"):** Populates Client's private Answer Set with word-boundary verbatim citations and strict past-vs-expiry date proximity validation.
- [x] **2.5 AI Evidence Verifier & Review Summary:** `POST /api/v1/connections/{id}/ai/summary` and org-level `ai_enabled` toggle.
- [x] **2.6 Cold-Start UI:** Document vault with download & expiry badges, AI mapping progress, and clickable citations.

---

### Phase 3: Daily Operations — Action Centre, Remediations, Risks, Boss Approval & Audit (`2027-01-22` – `2027-02-01`)
- [x] **3.1 Action Centre Inbox:** Unified Client & Supplier inbox.
- [x] **3.2 Control Reviews & Discussions:** Analyst overrides with expiry dates and two-sided client/supplier threaded discussions.
- [x] **3.3 Remediation ("Fix It") Workflow:** Full two-sided lifecycle (`open -> in_progress -> submitted -> verified -> closed`) with supplier start/submit actions and client verify/close.
- [x] **3.4 Configurable Risk Register:** Risk CRUD, `Likelihood × Impact` scoring, owners, and close/reopen history.
- [x] **3.5 Public "Boss Approval" Link:** Tokenized no-login decision page (`/p/approval/[token]`) with permanent executive decision capture.
- [x] **3.6 Immutable Audit Log:** Append-only `audit_logs` protected by PostgreSQL trigger (`trg_audit_logs_immutable`) + CSV export.

---

### Phase 4: Active Security — Go Outside-In Scanner, Supply Chain Graph & Threats (`2027-02-02` – `2027-02-12`)
- [x] **4.1 Pure Go Outside-In Scanner:** SSRF-protected Go scanner checking TLS/SSL, HTTP security headers, DNS/SPF/DMARC/CAA, and exposed ports.
- [x] **4.2 Automatic Contradiction Detector:** Cross-checks scan findings against questionnaire answers with human-readable descriptions.
- [x] **4.3 Multi-Hop Supply Chain Graph & Concentration Risk:** `critical_supplier_edges` CRUD, recursive Nth-party traversal, and chokepoint concentration view.
- [x] **4.4 Emerging Threats ("Fire Alarm"):** Org-isolated threat publishing (strictly scoped to publishing org, connected suppliers, and federated sub-entities) with 1-click vendor response workflow.

---

### Phase 5: Enterprise Scale, Integrations, Insights & Production Launch (`2027-02-13` – `2027-02-24`)
- [x] **5.1 Custom Private Questions:** Client-owned private questions per connection.
- [x] **5.2 Federated Organisations:** Parent/sub-entity hierarchy with rolled-up counts and announcements.
- [x] **5.3 Communities & Peer Review Sharing:** Sector communities, persistent posts, and explicit review-sharing grants.
- [x] **5.4 Insights Query Engine & Executive Dashboards:** Cross-vendor control filter builder + saved queries.
- [x] **5.5 External Integrations:**
  - [x] **Slack & MS Teams** SSRF-protected webhook config.
  - [x] **Jira** outbound config + secret-authenticated inbound webhook (`X-Chainmark-Jira-Secret`).
  - [x] **Outbound Procurement Webhooks** (HMAC-SHA256 signed, SSRF-protected).
- [ ] **5.6 Enterprise SAML / OIDC SSO Login Redirect:** Config CRUD & validation are live; full IdP SAML/OIDC redirect handshake is an optional future enterprise add-on.
- [x] **5.7 Production Deployment & Hardening:** Deployed live to Vercel (`chainmark-web` + `chainmark-api`) + NeonDB (`chainmark`) with QA security fixes verified.

---

## 3. Required External Accounts & Environment Variables

Set these up as we reach each phase (never commit real secrets to Git):

```bash
# Phase 0 — Core Infrastructure
DATABASE_URL="postgres://..."            # NeonDB (with pgvector enabled)
REDIS_URL="rediss://..."                 # Upstash / Managed Redis (for Asynq + rate limits)
APP_ENCRYPTION_KEY="<32-byte-hex>"       # AES-256-GCM key for stored OAuth/TOTP/SSO secrets
SESSION_SECRET="<64-byte-hex>"           # Cookie/session signing secret
NEXT_PUBLIC_API_URL="http://localhost:8080"

# Phase 2 — Storage, ClamAV & AI
R2_ACCOUNT_ID="..."
R2_ACCESS_KEY_ID="..."
R2_SECRET_ACCESS_KEY="..."
R2_BUCKET_NAME="chainmark-docs"
CLAMD_ADDR="localhost:3310"
ANTHROPIC_API_KEY="..."                  # Or GEMINI_API_KEY
EMBEDDING_API_KEY="..."                  # For pgvector PDF chunk embeddings

# Phase 3 — Transactional Email
RESEND_API_KEY="..."
EMAIL_FROM="alerts@yourdomain.com"

# Phase 5 — Integrations & Observability
SLACK_CLIENT_ID="..."
SLACK_CLIENT_SECRET="..."
JIRA_CLIENT_ID="..."
JIRA_CLIENT_SECRET="..."
LINEAR_CLIENT_ID="..."
LINEAR_CLIENT_SECRET="..."
SENTRY_DSN="..."
```

---

## 4. Living Session Log & Context Handoff Tracker

> **Instructions for every future session:** Whenever a task or milestone is completed (or a design decision changes), append a dated entry below AND check off the matching `[x]` item in Section 2 above.

| Date | Phase | What Was Completed / Decided | Next Immediate Step |
| :--- | :--- | :--- | :--- |
| `2026-12-27` | Planning | Completed first-principles teardown of Chainmark, defined all 9 full modules + 5 differentiators, locked in **Option 2 (Next.js + Pure Go + NeonDB + Redis/Asynq)**, and authored the 4 implementation blueprint files in `implementation/`. | Start **Phase 0.1**: Initialize monorepo (`apps/web`, `services/backend`, `packages/contracts`, `infra/docker-compose.yml`) and NeonDB migrations. |
| `2026-12-27` | Rebrand + UI Overhaul | Rebranded entire codebase, Go module (`chainmark/backend`), API headers/cookies/keys, docs, NeonDB project (`chainmark`), and Vercel projects (`chainmark-web`, `chainmark-api`) to **Chainmark** with a new geometric Plimsoll verification logo (`assets/icon.svg`). Deleted old `riskledger-*` Vercel projects. Fixed all desktop & mobile overflow/sidebar bugs, raised text contrast & readability, and visually verified all live screenshots across desktop (1440px) and mobile (390px) with zero horizontal overflow. | Live at `https://chainmark-web.vercel.app` & `https://chainmark-api.vercel.app`. |
| `2026-12-28` | QA Audit & Security Hardening | Fixed all reported QA issues: removed `localStorage` auth token (HTTP-only `cm_session` cookie only), fixed Bearer logout revocation, added login rate limiting (429), validated emails & policy thresholds, fixed `hosting_regions`/`allowed_domains` 500s, sanitized all Postgres 500 errors, isolated org-created threats, fixed Jira inbound webhook auth (`X-Chainmark-Jira-Secret`) & SSRF protection on webhooks/integrations, fixed vendor invite wrong-company domain matching, fixed AI mapping date proximity & word-boundary citations, enabled two-sided supplier discussion/remediation replies, added document `?raw=1` download, `ai/summary`, and team member invite/role management, and cleaned QA junk data in NeonDB. | Redeployed and verified live. |
| `2026-12-29` | Stakeholder Audit & Security Fixes | Full audit and fixes: merge requests now need the approver's consent and move only the requester's connection; MFA is enforced at login (no half sessions, TOTP replay blocked, pending-secret rotation); API keys carry a role capped at their creator's; closed cross-tenant IDORs (trust centre import, scan-now, assets, AI feedback, Jira push, risks, federation, custom answers, critical-supplier edges, network graph hop 2); SSRF-safe dialer for scanner, trust centre, Slack/Jira/webhooks; per-org Jira inbound secret; encrypted Slack URL; admin-only org/SSO/integration/webhook settings; password policy, email verification and reset flow; name-based invite auto-match removed; scheduled stale-asset re-scans (worker + `/internal/cron`); CORS `*.vercel.app` wildcard removed; Go 1.25 + Next 15.5.31 to clear known vulnerabilities; migration `004_security_hardening.sql`; security regression tests. | Apply migration 004 to NeonDB, set `CRON_SECRET`/`RESEND_API_KEY` and a Vercel cron entry, then redeploy both projects. |
