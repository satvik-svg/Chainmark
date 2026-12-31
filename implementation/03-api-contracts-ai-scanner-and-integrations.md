# 03 — API Contracts, Scoring Engine, AI Pipelines, Go Scanner & External Integrations

> **Project:** Chainmark  
> **Created:** 2026-12-27  
> **Last Updated:** 2026-12-27  
> **Scope:** Complete Go REST API specification, deterministic scoring & contradiction logic, AI pipelines, Go outside-in scanner, and all external integrations.

---

## 1. Go REST API Contract (`/api/v1/*`)

All endpoints return JSON, enforce strict tenant scoping via `active_org_id` from verified HTTP-only session cookies (or `Authorization: Bearer <api_key>`), and write state mutations to `audit_logs`.

### A. Auth, MFA, SSO & API Keys
* `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`
* `GET /api/v1/auth/session` — current user, active org, role, MFA status
* `GET /api/v1/auth/available-orgs`, `POST /api/v1/auth/switch-org`
* `POST /api/v1/auth/mfa/totp/setup`, `POST /api/v1/auth/mfa/totp/verify`, `POST /api/v1/auth/mfa/challenge`
* `GET /api/v1/sso/config`, `PUT /api/v1/sso/config`, `GET /api/v1/sso/login/:orgSlug`, `POST /api/v1/sso/callback`
* `GET /api/v1/auth/api-keys`, `POST /api/v1/auth/api-keys`, `DELETE /api/v1/auth/api-keys/:id`

### B. Orgs, Private Vendors, Network Invites & Merge Requests
* `GET /api/v1/org`, `PATCH /api/v1/org`, `GET /api/v1/org/users`, `POST /api/v1/org/users/invite`, `PATCH /api/v1/org/users/:id/role`
* `GET /api/v1/orgs/search?q=&domain=` — searches **only** non-private network orgs (never leaks private vendor pages)
* `POST /api/v1/vendors/private` — **Mode A:** creates silent private vendor record (ZERO emails sent)
* `POST /api/v1/vendors/invite` — **Mode B:** verified clients only, Redis rate-limited, creates connection request or invite email
* `GET /api/v1/connections`, `GET /api/v1/connections/:id`, `PATCH /api/v1/connections/:id` (criticality, policy, product)
* `POST /api/v1/connections/:id/respond` — Vendor approves, declines, or blocks a client request
* `POST /api/v1/connections/:id/upgrade-to-network` — links an existing private vendor page to a live network org
* `GET /api/v1/merge-requests`, `POST /api/v1/merge-requests`, `POST /api/v1/merge-requests/:id/resolve`

### C. Framework, Scoping, Products, Answers & Custom Questions
* `GET /api/v1/framework/active` — domains, scoping questions, typed controls, framework mappings
* `GET /api/v1/products`, `POST /api/v1/products`, `PATCH /api/v1/products/:id`
* `GET /api/v1/assessments/answer-sets/:id`, `PUT /api/v1/assessments/answer-sets/:id/scoping`, `PUT /api/v1/assessments/answer-sets/:id/answers`
* `GET /api/v1/connections/:id/effective-profile` — merges Vendor Official (or Private AI) + Product Overrides + Client Policy scoring + Contradiction flags
* `GET /api/v1/custom-questions`, `POST /api/v1/custom-questions`, `PUT /api/v1/connections/:id/custom-answers`

### D. Policies & Scoring
* `GET /api/v1/policies`, `POST /api/v1/policies`, `PUT /api/v1/policies/:id`, `GET /api/v1/policies/:id/applicable-vendors`
* `GET /api/v1/connections/:id/compliance` — live computed pass/fail breakdown per domain and overall score

### E. Documents, Trust Centres & AI Engine
* `POST /api/v1/documents/presign-upload` — returns short-lived Cloudflare R2 PUT URL + creates `pending` doc record
* `POST /api/v1/documents/:id/complete` — triggers `doc:virus_scan` -> `ai:index_document`
* `GET /api/v1/documents/:id/download` — rejects if `malware_scan_status != 'clean'`; returns short-lived signed R2 GET URL
* `POST /api/v1/vendors/:orgId/trust-centre/fetch` — queues `trust_centre:fetch`
* `POST /api/v1/connections/:id/ai/mapping-runs` — starts AI PDF + Trust Centre auto-fill
* `GET /api/v1/connections/:id/ai/mapping-runs/current` — live status (`sources_indexing` -> `run_in_progress` -> `completed` | `stuck`)
* `POST /api/v1/connections/:id/ai/summary` — generates executive summary
* `POST /api/v1/connections/:id/ai/review` — runs Domain Review Agent
* `POST /api/v1/ai/findings/:findingId/feedback` — records `accepted` / `edited` / `dismissed`

### F. Action Centre, Reviews, Remediations, Risks & Boss Approval
* `GET /api/v1/action-centre` — unified inbox (assigned controls, open remediations, threats, merge requests, review-sharing requests)
* `POST /api/v1/connections/:id/reviews`, `PUT /api/v1/connections/:id/controls/:controlId/review`
* `GET /api/v1/discussions/:id/messages`, `POST /api/v1/discussions/:id/messages`
* `GET /api/v1/remediations`, `POST /api/v1/remediations`, `PATCH /api/v1/remediations/:id/status`, `POST /api/v1/remediations/:id/push-jira`
* `GET /api/v1/risks`, `POST /api/v1/risks`, `PATCH /api/v1/risks/:id`, `GET/PUT /api/v1/risks/matrix-config`
* `POST /api/v1/connections/:id/business-approval` — generates signed public URL & emails executive
* `GET /api/v1/public/approvals/:token`, `POST /api/v1/public/approvals/:token/decide` — **No login required**, validated by SHA-256 token hash + expiry

### G. Supply Chain Graph, Go Scanner & Emerging Threats
* `GET /api/v1/own-critical-suppliers`, `POST /api/v1/own-critical-suppliers`, `DELETE /api/v1/own-critical-suppliers/:id`
* `GET /api/v1/network/graph?depth=4` — returns nodes, edges, and **Concentration Risk** chokepoint summary
* `GET /api/v1/external-monitoring/assets`, `POST /api/v1/external-monitoring/assets`, `POST /api/v1/external-monitoring/assets/:id/scan-now`
* `GET /api/v1/connections/:id/external-monitoring/results`
* `GET /api/v1/threats`, `POST /api/v1/threats/:id/publish` (admin/federated), `GET /api/v1/threats/:id/metrics`, `PUT /api/v1/threats/:id/respond`

### H. Federated Orgs, Communities, Insights, Integrations & Audit
* `GET /api/v1/federated/overview`, `GET /api/v1/federated/suppliers`, `POST /api/v1/federated/sub-entities`, `DELETE /api/v1/federated/sub-entities/:id` (unlinks the company, keeps its data), `POST /api/v1/federated/communications`
* `GET /api/v1/communities`, `POST /api/v1/communities/:id/join`, `POST /api/v1/communities/:id/leave`, `POST /api/v1/communities/:id/posts`, `GET /api/v1/review-sharing/grants`, `POST /api/v1/review-sharing/grants` (`supplier_org_id`, asks every company in the caller's groups), `GET /api/v1/review-sharing/grants/:id` (the shared review), `PATCH /api/v1/review-sharing/grants/:id` (`status`, `share_risks`, `share_notes`, `notes`)
* `POST /api/v1/insights/query`, `GET/POST /api/v1/insights/saved-queries`, `GET /api/v1/reporting/executive`
* `GET/PUT /api/v1/integrations/:provider`, `POST /api/v1/integrations/jira/webhook` (inbound 2-way sync), `GET/POST/DELETE /api/v1/webhooks`
* `GET /api/v1/audit-logs?resource_type=&from=&to=` + `GET /api/v1/audit-logs/export.csv`

---

## 2. Deterministic Scoring & Contradiction Engine (`internal/scoring`)

Every control evaluation runs deterministically in Go (fast, auditable, zero LLM hallucination):

1. **Resolve Effective Answer Layer:**
   * Start with `vendor_official` Company Answer Set (or `client_ai_private` if the vendor is private/unresponsive).
   * Overlay Product-level overrides (if a specific `product_id` is attached).
   * Apply any explicit Analyst Override from `control_reviews`.
2. **Apply Scoping Rules:**
   * Evaluate `controls.scoping_rule_json` against `scoping_answers`. If excluded → `OutOfScope` (does not penalize score).
3. **Evaluate All 7 Typed Formats Against Client Policy:**
   * `yes_compliant` → pass iff `value == true`
   * `no_compliant` → pass iff `value == false`
   * `yes_with_expiry_date` → pass iff `value == true && expiry_date > NOW()`
   * `yes_with_past_date` → pass iff `value == true && NOW() - performed_date <= policy.max_days`
   * `at_least` → pass iff `numeric_value >= policy.min_value`
   * `at_max` → pass iff `numeric_value <= policy.max_value`
   * `multiselect_at_max` → pass iff `len(selected) <= policy.max_items`
4. **Compute Compliance Score:**
   * `score = (compliant_required_controls / total_in_scope_required_controls) * 100`
5. **Run Contradiction Cross-Checks:**
   * Whenever a control has a `scanner_check_key`, compare the answer against the latest `external_scan_results`:
     * Example 1: Control *"DMARC email spoofing protection enforced"* = `Yes`, Scanner `dns_email.dmarc_policy == "none"` → flag **`CONTRADICTION`**.
     * Example 2: Control *"All public web endpoints use valid TLS 1.2+"* = `Yes`, Scanner `tls.expired == true || tls.min_version < 1.2` → flag **`CONTRADICTION`**.
     * Example 3: Control *"No databases directly exposed to the public internet"* = `Yes`, Scanner `ports.exposed_db_ports` non-empty → flag **`CONTRADICTION`**.

---

## 3. AI Pipelines Blueprint (`internal/ai`)

All AI features respect the org-level `ai_enabled` toggle, run asynchronously via Asynq, and **always require human visibility/citations**.

### Pipeline 1: Document Indexing (`ai:index_document`)
1. Download virus-free (`clean`) PDF from R2.
2. Extract text **page by page** (preserving exact `page_number`).
3. Split into overlapping ~600-token chunks with page metadata.
4. Generate embeddings and bulk-insert into `document_chunks` (`pgvector`).

### Pipeline 2: AI Auto-Fill Mapping Run (`ai:mapping_run`)
1. Update `ai_mapping_runs.status = 'run_in_progress'`.
2. For each in-scope control batch (grouped by domain for context efficiency):
   * Retrieve top-K relevant `document_chunks` via `pgvector` cosine similarity + structured `trust_centre_records`.
   * Call LLM with strict JSON schema output matching the control's exact type (`yes_compliant`, `yes_with_expiry_date`, etc.) + required `citations: [{document_id, page, exact_quote}]` + `confidence` (`0.0–1.0`).
   * **Hard hallucination guardrail:** If no chunk directly supports an answer, the prompt MUST return `null` ("Not found in provided evidence")—never guess.
3. Upsert into the Client's private `answer_set` (`source_layer = 'client_ai_private'`) and extract any detected certificate expiry dates onto `documents.expires_at`.

### Pipeline 3: AI Evidence Verifier (`ai:verify_evidence`)
Triggered whenever a vendor or client attaches a PDF to a control answer:
1. Checks **Entity Match**: Does the organisation name on the certificate/report match `supplier_org.name` (or parent/subsidiary)?
2. Checks **Date Validity**: Extracts issue/expiry dates and flags expired or >12-month-old reports.
3. Checks **Claim Alignment**: Confirms the PDF content actually supports the control answer; outputs `verified`, `warning`, or `contradiction` with a 1-sentence explanation + page citation.

### Pipeline 4: Trust Centre Importer (`trust_centre:fetch`)
1. Fetches public Trust Centre HTML / JSON endpoints safely (strict SSRF protection blocking private/internal IP ranges!).
2. Extracts structured fields via LLM + parser: certifications, available questionnaires (`SOC 2`, `ISO 27001`, `CAIQ`, `SIG`), DPA/sub-processor URLs, data residency regions, pen-test cadence, and AI training posture (`trains_on_customer_data`).

---

## 4. Pure Go Outside-In Security Scanner (`internal/scanner`)

Built directly in Go inside the Asynq worker for massive concurrency and zero fake ratings. **SSRF Safety Rule:** Before dialing any host, resolve DNS and explicitly block RFC1918 private IPs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), loopback (`127.0.0.0/8`), and link-local/metadata IPs (`169.254.0.0/16`).

1. **TLS / SSL Check (`crypto/tls`):**
   * Connect to `:443` with 5s timeout.
   * Check valid certificate chain, hostname match, days until expiry (`<30d` warning, `<=0d` critical), TLS protocol version (`< TLS 1.2` critical), and cipher strength.
2. **HTTP Security Headers (`net/http`):**
   * Inspect `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and HTTP→HTTPS redirect.
3. **DNS & Email Anti-Spoofing (`net.LookupTXT` / `miekg/dns`):**
   * Check **SPF** record presence & strictness (`-all` vs `~all` vs missing).
   * Check **DMARC** (`_dmarc.<domain>`) presence & policy (`p=reject` / `p=quarantine` vs `p=none` / missing).
   * Check common **DKIM** selectors, **CAA** records, and **MX** hygiene.
4. **Safe Critical Port Check (`net.DialTimeout`):**
   * Bounded concurrent check (max 10 ports, 2s timeout each, strictly non-intrusive TCP connect only—no exploitation) on high-risk ports that should rarely face the public internet: `21` (FTP), `22` (SSH), `23` (Telnet), `3389` (RDP), `3306` (MySQL), `5432` (Postgres), `6379` (Redis), `27017` (MongoDB), `9200` (Elasticsearch).
5. **Grading:** Computes transparent `A–F` grade per scan type with human-readable fix instructions.

---

## 5. External Integrations Blueprint (`internal/integrations`)

| Integration | Auth / Setup | Outbound Flow | Inbound Flow |
| :--- | :--- | :--- | :--- |
| **Resend (Email)** | `RESEND_API_KEY` + verified sender domain | Sends vendor invites, 30-day cert expiry alerts, overdue fix nudges, Boss Approval links, and threat alerts via `email:send` Asynq task. | Webhook `/api/v1/webhooks/resend` tracks bounces/complaints to auto-suppress dead addresses. |
| **Slack / MS Teams** | OAuth 2.0 (or Incoming Webhook URL per org) | `webhook:deliver` sends formatted Block Kit / Adaptive Card alerts on: new risk, vendor replied, contradiction flagged, cert expiring, threat published, vendor approved. | Optional interactive button links back to Action Centre. |
| **Jira / Linear** | OAuth 2.0 (Atlassian Cloud / Linear) + project key config | Analyst clicks **"Sync to Jira/Linear"** on a Remediation or Risk → Go worker calls REST/GraphQL API to create issue and stores `jira_issue_key` / `linear_issue_id`. | Inbound webhook `/api/v1/integrations/jira/webhook` (verified secret) listens for status changes (`Done` / `Closed`) and updates remediation status + posts discussion note automatically (**2-way sync**). |
| **Cloudflare R2 + ClamAV** | S3 Access Key + Bucket + internal `clamd:3310` | API generates presigned PUT URL → browser uploads directly to R2 → worker streams file to `clamd` `INSTREAM` → marks `clean` or quarantines/deletes `infected`. | N/A |
| **Procurement / ERP Webhooks** | Org configures target URL + auto-generated `signing_secret` | Fires JSON events (`vendor.approved`, `vendor.rejected`, `risk.opened`, `cert.expired`, `threat.affected`) with `X-Chainmark-Signature: t=...,v1=<HMAC-SHA256>` header + 6 retries. | Clients can also query `GET /api/v1/connections/:id/compliance` using their API key. |

---

## 6. Security & Anti-Spam Guardrails

1. **Invite Anti-Spam:**
   * Only `is_verified_client = true` orgs can send Mode B invites (self-serve trial orgs capped at 5 invites/day via Redis token bucket).
   * Per-recipient cooldown: cannot re-invite the same `(client_org_id, invite_email)` more than once every 72 hours.
   * Vendors can click **Block** on unwanted client orgs.
2. **Encrypted Secrets at Rest:**
   * All stored OAuth tokens, webhook signing secrets, SSO secrets, and TOTP secrets are encrypted using AES-256-GCM with an app master key (`APP_ENCRYPTION_KEY`) before writing to Postgres.
3. **Immutable Audit Trail:**
   * Go middleware logs every mutating request + explicit domain events (`review.approved`, `approval.boss_decided`, `merge.approved`, `answer.updated`) to `audit_logs`. Database role for the API has `INSERT, SELECT` only on `audit_logs` (no `UPDATE` or `DELETE`).
4. **Public Boss Approval Security:**
   * Tokens are 32-byte cryptographically random strings; only the SHA-256 hash is stored in DB. Tokens expire automatically (default 14 days) and become read-only immediately after one decision is submitted.
