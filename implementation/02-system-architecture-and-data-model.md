# 02 — System Architecture, Tech Stack, Database Schema & Queue Topology

> **Project:** Chainmark  
> **Created:** 2026-12-27  
> **Last Updated:** 2026-12-27  
> **Architecture:** Next.js (TypeScript) Frontend + Pure Go REST API + Go Asynq Worker + NeonDB (PostgreSQL + pgvector) + Redis

---

## 1. High-Level System Architecture

```text
                       ┌──────────────────────────────────────┐
                       │   Next.js 15 App (TypeScript / UI)   │
                       │  • Marketing + App + Boss Approval   │
                       │  • Tailwind + shadcn/ui + React Flow │
                       │  • TanStack Query + TanStack Table   │
                       └──────────────────┬───────────────────┘
                                          │ HTTPS / REST JSON + WebSocket (SSE)
                                          │ (Typed via OpenAPI -> TS codegen)
                                          ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                     Go Core API Service (services/api)                       │
│  • Go 1.23+ • Chi Router • pgx/v5 + sqlc • Structured slog • OpenAPI 3.1    │
│  • Auth/Sessions (HTTP-only cookies), TOTP MFA, SAML/OIDC SSO, RBAC, API Keys│
│  • Policy Scoring Engine • Graph Queries • Audit Middleware • Webhook Signer │
└──────────────┬───────────────────────────────────────┬───────────────────────┘
               │ SQL + pgvector                        │ Enqueue Jobs / Rate Limits
               ▼                                       ▼
┌──────────────────────────────┐        ┌──────────────────────────────────────┐
│    NeonDB (PostgreSQL 16+)   │        │         Redis (Upstash / Managed)    │
│  • Relational Core Tables    │        │  • Asynq Job Queues & Cron Scheduler │
│  • Recursive Graph Queries   │        │  • Invite & API Rate Limiting        │
│  • pgvector (PDF embeddings) │        │  • Session / Cache Layer             │
└──────────────▲───────────────┘        └──────────────────┬───────────────────┘
               │                                           │ Consume Jobs
               │                                           ▼
               │                        ┌──────────────────────────────────────┐
               │                        │    Go Background Worker (Asynq)      │
               └────────────────────────┤  • AI PDF Parser & Mapping Runs      │
                                        │  • Trust Centre Scraper              │
                                        │  • Pure Go Outside-In Scanner        │
                                        │  • ClamAV Virus Scan Orchestrator    │
                                        │  • Contradiction Cross-Checker       │
                                        │  • Resend Emails & Daily Cron Nudges │
                                        │  • Slack / Teams / Jira / Webhooks   │
                                        └──────────┬───────────────────────────┘
                                                   │
                 ┌────────────────────┬────────────┴──────────┬────────────────┐
                 ▼                    ▼                       ▼                ▼
          Cloudflare R2          ClamAV Daemon          Claude / Gemini     Resend / Slack /
       (Encrypted Docs S3)     (Malware Scanning)        (LLM + Embed)     Jira / Webhooks
```

---

## 2. Exact Tech Stack & Why Each Tool Was Chosen

| Layer | Technology | Why |
| :--- | :--- | :--- |
| **Frontend Web App** | **Next.js 15 (App Router) + React 19 + TypeScript** | Fast SSR/CSR, clean routing for Dashboard, Marketing, and public no-login Boss Approval pages. |
| **UI & Visualizations** | **Tailwind CSS + shadcn/ui + React Flow (`@xyflow/react`) + TanStack Table & Query + Recharts** | Crisp enterprise UI, smooth 4th/5th-party interactive dependency graph, fast 500-vendor filterable grids. |
| **API-to-UI Type Safety** | **OpenAPI 3.1 (`oapi-codegen` in Go + `openapi-typescript` in Next.js)** | Single source of truth for API schemas so Go backend and TypeScript frontend never drift out of sync. |
| **Backend API** | **Go 1.23+ (`go-chi/chi`, `jackc/pgx/v5`, `sqlc`, `goose`)** | Blazing fast, tiny memory footprint, compile-time SQL type safety via `sqlc`, effortless concurrency. |
| **Database** | **NeonDB (PostgreSQL 16+ with `pgvector`)** | Serverless branching (dev/preview/prod branches), strong ACID transactions, native recursive CTEs for supply-chain graphs, and `pgvector` for AI PDF citations—all in 1 database. |
| **Background Queue & Cron** | **Redis + `hibiken/asynq` (Go's BullMQ equivalent)** | Persistent Redis queues, exponential retry backoff, priority queues (`critical`, `default`, `low`), scheduled daily cron jobs, plus web monitoring UI (`asynqmon`). |
| **Auth, MFA & SSO** | **Custom Go Auth + `argon2id` + `pquerna/otp` (TOTP MFA) + `crewjam/saml` & `coreos/go-oidc` (Enterprise SSO)** | Zero per-MAU vendor lock-in, full control over multi-org switching, HTTP-only secure cookies, JIT SSO provisioning, and scoped customer API keys. |
| **Object Storage & AV** | **Cloudflare R2 (AWS SDK v2 Go S3 client) + ClamAV (`clamd` TCP stream)** | Zero egress fees, presigned short-lived upload/download URLs, real malware scanning on every uploaded file. |
| **AI & PDF Extraction** | **Anthropic Claude API / Google Gemini API + `pdfcpu` / `unidoc` or sidecar `pdftotext` + text embeddings** | Reliable structured JSON extraction with page-level tracking and `pgvector` citation lookup. |
| **Email & Integrations** | **Resend Go SDK + Slack/Teams/Jira OAuth2 & Webhooks** | Clean transactional delivery, bounce tracking, and 2-way ticket sync. |
| **Observability** | **Go `log/slog` + OpenTelemetry + Sentry + Prometheus/Grafana** | Production error tracking, queue latency alerts, and full request tracing. |
| **Deployment** | **Vercel** (Next.js) + **Railway / Fly.io** (Go API + Go Asynq Worker + ClamAV) + **NeonDB** + **Upstash Redis** | Fast to deploy, clean horizontal scaling, low idle cost. |

---

## 3. Monorepo Folder Structure

```text
chainmark/
├── implementation/                 # Living architecture, API, and progress docs (these 4 files)
├── packages/
│   └── contracts/
│       └── openapi.yaml            # Single source of truth for Go <-> Next.js types
├── apps/
│   └── web/                        # Next.js 15 TypeScript Frontend
│       ├── src/
│       │   ├── app/
│       │   │   ├── (marketing)/    # Public landing, free PDF/URL risk check tool
│       │   │   ├── (auth)/         # Login, MFA challenge, SSO callback, org switcher
│       │   │   ├── (dashboard)/    # Client + Supplier + Federated workspaces
│       │   │   │   ├── action-centre/
│       │   │   │   ├── vendors/    # Active, Private, Invites, Detail + Products
│       │   │   │   ├── profile/    # Vendor's own official profile & scoping
│       │   │   │   ├── policies/   # Custom Pass/Fail rulebooks
│       │   │   │   ├── risks/      # Risk register + Likelihood x Impact matrix
│       │   │   │   ├── remediations/
│       │   │   │   ├── network/    # 4th/Nth-party React Flow graph + concentration table
│       │   │   │   ├── threats/    # Emerging Threats ("Fire Alarm")
│       │   │   │   ├── communities/# Peer communities & review sharing
│       │   │   │   ├── insights/   # Cross-vendor search & executive dashboards
│       │   │   │   └── settings/   # Users, RBAC, SSO, AI toggle, Slack/Jira/Webhooks, API keys
│       │   │   └── p/approval/[token]/  # Public no-login Boss Approval page
│       │   ├── components/
│       │   └── lib/api/            # Generated typed API client from openapi.yaml
├── services/
│   ├── backend/                    # Pure Go Module (shared domain + 2 binaries: api & worker)
│   │   ├── cmd/
│   │   │   ├── api/main.go         # HTTP REST API server
│   │   │   └── worker/main.go      # Asynq background worker + cron scheduler
│   │   ├── internal/
│   │   │   ├── config/             # Env parsing & validation
│   │   │   ├── db/
│   │   │   │   ├── migrations/     # Goose SQL migrations (versioned)
│   │   │   │   ├── queries/        # Raw SQL files for sqlc
│   │   │   │   └── sqlc/           # Generated type-safe Go DB code
│   │   │   ├── auth/               # Sessions, Argon2, MFA, SAML/OIDC, RBAC, API keys
│   │   │   ├── orgs/               # Orgs, private vendors, invites, rate limits, merge requests
│   │   │   ├── framework/          # Domains, 7 typed controls, scoping, product overrides
│   │   │   ├── scoring/            # Deterministic Policy evaluation + contradiction engine
│   │   │   ├── documents/          # R2 presigned URLs, ClamAV scan, expiry tracking
│   │   │   ├── ai/                 # PDF chunking, pgvector, Trust Centre reader, mapping, review agent
│   │   │   ├── workflow/           # Reviews, discussions, remediations, risks, boss approvals
│   │   │   ├── network/            # 4th/nth-party graph traversal & concentration risk analytics
│   │   │   ├── scanner/            # Pure Go TLS, HTTP headers, DNS/SPF/DKIM/DMARC, port scanner
│   │   │   ├── threats/            # Emerging threats broadcast & live blast-radius metrics
│   │   │   ├── communities/        # Sector cohorts & peer review sharing grants
│   │   │   ├── insights/           # Dynamic cross-vendor query engine & reporting
│   │   │   ├── integrations/       # Resend, Slack/Teams, Jira/Linear 2-way sync, outbound webhooks
│   │   │   ├── audit/              # Append-only audit logger middleware & exporter
│   │   │   └── jobs/               # Asynq task definitions, payloads, handlers, cron registry
│   │   ├── go.mod
│   │   └── sqlc.yaml
└── infra/
    ├── docker-compose.yml          # Local Postgres (pgvector) + Redis + ClamAV + Asynqmon
    └── Dockerfile.backend
```

---

## 4. Complete NeonDB PostgreSQL Schema Design

All tables use `UUID` primary keys (`gen_random_uuid()`), `TIMESTAMPTZ` UTC timestamps, and strict foreign-key constraints. Tenant isolation is enforced in Go middleware **and** query-level `WHERE org_id = $1`.

### A. Identity, Auth, Multi-Tenancy & Federation
* `users` (`id`, `email` UNIQUE, `password_hash`, `full_name`, `mfa_enabled`, `totp_secret_enc`, `email_verified_at`, `created_at`)
* `sessions` (`id`, `user_id`, `active_org_id`, `token_hash` UNIQUE, `mfa_verified`, `ip_address`, `user_agent`, `expires_at`, `created_at`)
* `organisations` (`id`, `name`, `normalized_name`, `primary_domain`, `company_reg_number`, `org_type` ENUM[`client`, `supplier`, `both`, `federated_parent`], `is_verified_client` BOOL, `is_private_record` BOOL, `private_owner_org_id` NULLABLE FK, `ai_enabled` BOOL, `trust_centre_url`, `created_at`)
  * *Privacy note:* When a Client creates a **Silent Private Vendor Page**, `is_private_record = true` and `private_owner_org_id = client_org_id`. No other org can ever search or view it.
* `org_memberships` (`id`, `org_id`, `user_id`, `role` ENUM[`owner`, `admin`, `analyst`, `viewer`], `created_at`, UNIQUE(`org_id`, `user_id`))
* `federated_sub_entities` (`parent_org_id`, `child_org_id`, `created_at`, PRIMARY KEY(`parent_org_id`, `child_org_id`))
* `org_sso_configs` (`org_id` PK, `provider` ENUM[`saml`, `oidc`], `enforced` BOOL, `default_role`, `metadata_xml_or_issuer`, `client_id`, `client_secret_enc`, `allowed_domains` TEXT[])
* `api_keys` (`id`, `org_id`, `name`, `key_prefix`, `key_hash`, `scopes` TEXT[], `last_used_at`, `expires_at`, `revoked_at`, `created_by`)

### B. Standardized Framework, Scoping, Products & Custom Questions
* `framework_versions` (`id`, `version_tag` e.g. `2026.2`, `is_active`, `published_at`)
* `control_domains` (`id`, `framework_version_id`, `code` e.g. `A`..`K`, `XA`..`XC`, `name`, `is_addon`, `sort_order`)
* `scoping_questions` (`id`, `framework_version_id`, `code`, `prompt`, `help_text`, `sort_order`)
* `controls` (`id`, `domain_id`, `code` e.g. `A.1.1`, `title`, `question_text`, `guidance_text`, `control_type` ENUM[`yes_compliant`, `no_compliant`, `yes_with_expiry_date`, `yes_with_past_date`, `at_least`, `at_max`, `multiselect_at_max`], `options_json`, `product_overridable` BOOL, `scoping_rule_json` — defines which scoping answer marks this `OutOfScope`, `scanner_check_key` NULLABLE — links to Go scanner for contradiction checks, `framework_mappings_json` — ISO/SOC2/NIST/DORA tags)
* `products` (`id`, `supplier_org_id`, `name`, `description`, `category`, `hosting_regions` TEXT[], `created_at`)
* `answer_sets` (`id`, `supplier_org_id`, `product_id` NULLABLE, `connection_id` NULLABLE, `source_layer` ENUM[`vendor_official`, `client_ai_private`, `trust_centre_public`], `framework_version_id`, `updated_at`)
  * *2-Layer Guarantee:* Vendor's official answers have `source_layer = 'vendor_official'` and `connection_id = NULL`. Client's private AI/manual answers have `source_layer = 'client_ai_private'` and `connection_id = <client_connection_id>`.
* `scoping_answers` (`answer_set_id`, `scoping_question_id`, `answer_bool`, `updated_at`)
* `control_answers` (`id`, `answer_set_id`, `control_id`, `value_json`, `expiry_date` NULLABLE, `performed_date` NULLABLE, `notes`, `ai_generated` BOOL, `ai_confidence` FLOAT, `ai_citations_json` — `[{document_id, page, quote}]`, `evidence_verification_status` ENUM[`unverified`, `verified`, `warning`, `contradiction`], `evidence_verification_notes`, `updated_by`, `updated_at`)
* `custom_questions` (`id`, `client_org_id`, `title`, `question_text`, `control_type`, `required`, `created_at`)
* `custom_question_answers` (`id`, `connection_id`, `custom_question_id`, `value_json`, `notes`, `answered_by`, `updated_at`)

### C. Connections, Policies, Invites & Merge Requests
* `connections` (`id`, `client_org_id`, `supplier_org_id`, `product_id` NULLABLE, `mode` ENUM[`private_only`, `network_invited`, `network_connected`, `declined`, `revoked`], `criticality` ENUM[`critical`, `high`, `medium`, `low`], `policy_id` NULLABLE, `invite_email`, `invited_at`, `approved_at`, `next_review_due_at`, `created_at`)
* `policies` (`id`, `client_org_id`, `name`, `description`, `is_default`, `created_at`)
* `policy_rules` (`id`, `policy_id`, `control_id`, `is_required` BOOL, `threshold_json` — e.g. `{"max_days": 365}` or `{"min_value": 5000000}`, `severity` ENUM[`critical`, `high`, `medium`, `low`])
* `merge_requests` (`id`, `source_org_id`, `target_org_id`, `requested_by_user_id`, `detection_reason`, `status` ENUM[`pending`, `approved`, `rejected`], `reviewed_by`, `reviewed_at`, `created_at`)

### D. Documents, Trust Centres & AI Mapping Runs
* `documents` (`id`, `owner_org_id`, `connection_id` NULLABLE — NULL means shared vendor doc; non-NULL means private client doc, `file_name`, `mime_type`, `size_bytes`, `r2_object_key`, `sha256_hash`, `malware_scan_status` ENUM[`pending`, `clean`, `infected`, `failed`], `doc_category` ENUM[`soc2`, `iso27001`, `pentest`, `policy`, `dpa`, `insurance`, `other`], `expires_at` NULLABLE, `expiry_reminder_sent_at` NULLABLE, `uploaded_by`, `created_at`)
* `document_control_links` (`document_id`, `control_answer_id`)
* `document_chunks` (`id`, `document_id`, `page_number`, `chunk_index`, `content`, `embedding` `vector(1536)`) — indexed with `HNSW` in `pgvector` for fast citation retrieval!
* `trust_centre_records` (`id`, `supplier_org_id`, `source_url`, `access_type` ENUM[`open`, `portal`, `email`], `structured_data_json` — certs, questionnaires, legal docs, data residency, pen-test cadence, AI posture, `last_fetched_at`)
* `ai_mapping_runs` (`id`, `connection_id`, `answer_set_id`, `status` ENUM[`queued`, `sources_indexing`, `run_in_progress`, `completed`, `failed`, `stuck`], `source_document_ids` UUID[], `include_trust_centre` BOOL, `controls_mapped_count`, `error_message`, `started_at`, `completed_at`)
* `ai_review_findings` (`id`, `connection_id`, `control_id` NULLABLE, `finding_type` ENUM[`gap`, `contradiction`, `evidence_mismatch`, `summary`], `severity`, `summary_text`, `recommended_action`, `analyst_feedback` ENUM[`accepted`, `edited`, `dismissed`] NULLABLE, `created_at`)

### E. Reviews, Discussions, Remediations, Risks & Boss Approval
* `connection_reviews` (`id`, `connection_id`, `status` ENUM[`in_review`, `reviewed`, `reviewed_approved`, `reviewed_rejected`], `compliance_score` FLOAT, `non_compliant_count`, `open_risks_count`, `expires_at`, `summary_notes`, `reviewed_by`, `created_at`)
* `control_reviews` (`id`, `connection_id`, `control_id`, `assigned_to_user_id`, `override_status` ENUM[`none`, `compliant`, `not_compliant`, `out_of_scope`], `review_status` ENUM[`pending`, `approved`, `rejected`], `notes`, `reviewed_by`, `reviewed_at`)
* `discussions` (`id`, `connection_id`, `control_id` NULLABLE, `remediation_id` NULLABLE, `created_at`)
* `discussion_messages` (`id`, `discussion_id`, `sender_user_id`, `sender_org_id`, `body`, `created_at`)
* `remediation_requests` (`id`, `connection_id`, `control_id`, `title`, `description`, `priority`, `due_date`, `status` ENUM[`open`, `in_progress`, `submitted`, `verified`, `closed`, `rejected`], `jira_issue_key` NULLABLE, `linear_issue_id` NULLABLE, `created_by`, `updated_at`)
* `risk_matrix_configs` (`org_id` PK, `likelihood_levels_json`, `impact_levels_json`, `auto_score` BOOL, `mandatory_scoring` BOOL)
* `risks` (`id`, `client_org_id`, `connection_id`, `risk_number` INT, `name`, `description`, `risk_type`, `status` ENUM[`open`, `mitigated`, `accepted`, `closed`], `likelihood` INT, `impact` INT, `risk_score` INT, `owner_user_id`, `jira_issue_key` NULLABLE, `opened_by`, `opened_at`, `closed_by`, `closed_at`, `updated_at`)
* `business_approval_requests` (`id`, `connection_id`, `token_hash` UNIQUE, `approver_name`, `approver_email`, `context_snapshot_json`, `status` ENUM[`pending`, `approved`, `rejected`, `expired`], `decision_comment`, `signoff_document_id` NULLABLE, `expires_at`, `decided_at`, `created_by`)

### F. Supply Chain Graph, External Scanning & Emerging Threats
* `critical_supplier_edges` (`id`, `org_id`, `supplier_org_id`, `product_id` NULLABLE, `service_description`, `criticality`, `created_at`, UNIQUE(`org_id`, `supplier_org_id`, `product_id`))
  * *Multi-hop SQL:* Queried via Postgres `WITH RECURSIVE` with cycle detection (`ARRAY` path tracking) up to depth `N` (default 5 hops).
* `external_assets` (`id`, `supplier_org_id`, `asset_type` ENUM[`domain`, `ip`], `value`, `status` ENUM[`active`, `disabled`], `discovery_status` ENUM[`verified`, `pending_review`], `created_at`)
* `external_scan_results` (`id`, `asset_id`, `scan_type` ENUM[`tls`, `http_headers`, `dns_email`, `ports`], `grade` ENUM[`A`, `B`, `C`, `D`, `F`], `open_ports_count`, `findings_json`, `scanned_at`)
* `emerging_threats` (`id`, `created_by_org_id` NULLABLE — NULL = platform-wide, `title`, `cve_ids` TEXT[], `severity`, `description`, `questions_json`, `published_at`)
* `emerging_threat_responses` (`id`, `threat_id`, `supplier_org_id`, `status` ENUM[`not_affected`, `investigating`, `affected`, `fixed`], `answers_json`, `notes`, `updated_by`, `updated_at`, UNIQUE(`threat_id`, `supplier_org_id`))

### G. Communities, Integrations, Insights & Immutable Audit Log
* `communities` (`id`, `name`, `sector`, `description`, `created_at`)
* `community_members` (`community_id`, `org_id`, `role`, `joined_at`)
* `community_posts` (`id`, `community_id`, `author_org_id`, `author_user_id`, `title`, `body`, `created_at`)
* `review_sharing_grants` (`id`, `community_id`, `supplier_org_id`, `owner_client_org_id`, `recipient_client_org_id`, `status` ENUM[`requested`, `approved`, `revoked`], `share_risks` BOOL, `share_notes` BOOL, `created_at`)
* `integration_connections` (`id`, `org_id`, `provider` ENUM[`slack`, `teams`, `jira`, `linear`], `config_json`, `credentials_enc`, `enabled` BOOL, `updated_at`)
* `outbound_webhooks` (`id`, `org_id`, `target_url`, `signing_secret_enc`, `events` TEXT[], `enabled` BOOL, `created_at`)
* `saved_queries` (`id`, `org_id`, `name`, `query_definition_json`, `created_by`, `created_at`)
* `audit_logs` (`id`, `org_id`, `actor_user_id` NULLABLE, `actor_label`, `action`, `resource_type`, `resource_id`, `before_json`, `after_json`, `ip_address`, `created_at`) — **Append-only table (no UPDATE/DELETE privileges for the app DB role).**

---

## 5. Redis + Asynq Background Queue Topology

We run **3 priority queues** in `services/backend/cmd/worker`:

| Queue (Priority) | Task Type | Purpose | Retry Policy |
| :--- | :--- | :--- | :--- |
| **`critical` (6)** | `doc:virus_scan` | Streams newly uploaded R2 object through ClamAV before unlocking download | 3 retries |
| **`critical` (6)** | `email:send` | Sends invites, MFA/SSO alerts, Boss Approval links, threat alerts via Resend | 5 retries (exp backoff) |
| **`critical` (6)** | `webhook:deliver` | Delivers HMAC-signed webhooks to Procurement/ERP + Slack/Teams alerts | 6 retries (exp backoff) |
| **`default` (3)** | `ai:index_document` | Extracts PDF text by page, chunks, creates embeddings in `pgvector` | 3 retries |
| **`default` (3)** | `ai:mapping_run` | Maps indexed PDFs + Trust Centre into standardized Answer Set with citations | 2 retries (tracks `stuck`) |
| **`default` (3)** | `ai:verify_evidence` | Checks uploaded PDFs for org name, expiry date, and claim proof | 3 retries |
| **`default` (3)** | `ai:generate_review` | Generates Profile Summary + Domain Review Agent findings | 2 retries |
| **`default` (3)** | `trust_centre:fetch` | Scrapes/parses vendor public Trust Centre URL into structured record | 3 retries |
| **`default` (3)** | `integration:jira_sync` | Creates/updates Jira or Linear tickets from Remediations & Risks | 5 retries |
| **`low` (1)** | `scanner:run_asset` | Pure Go TLS, HTTP header, DNS/SPF/DKIM/DMARC, and open port scan | 2 retries |
| **`low` (1)** | `scanner:contradictions` | Compares latest scan results against questionnaire answers and flags lies | 3 retries |
| **Asynq Scheduler (Cron)** | `cron:daily_reminders` (`0 8 * * *`) | 30-day doc expiry warnings, overdue remediation nudges, annual review reminders | Idempotent daily run |
| **Asynq Scheduler (Cron)** | `cron:weekly_scans` (`0 2 * * 0`) | Schedules `scanner:run_asset` across all active external assets | Batched / staggered |
| **Asynq Scheduler (Cron)** | `cron:stuck_ai_watchdog` (`*/15 * * * *`) | Marks AI mapping runs stuck > 20 mins as `stuck` so users can retry cleanly | Every 15 mins |
