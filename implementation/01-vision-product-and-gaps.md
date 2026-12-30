# 01 — Product Vision, Core Features & Competitive Strategy

> **Project:** Chainmark (Active Supply Chain Security & Third-Party Risk Management Platform)  
> **Created:** 2026-12-27  
> **Last Updated:** 2026-12-27  
> **Current Status:** Planning Complete — Ready for Phase 0 Implementation  
> **Chosen Stack:** Next.js (TypeScript) + Pure Go Backend + NeonDB (PostgreSQL + pgvector) + Redis / Asynq  
> **Reference Architecture:** [02-architecture-and-database-schema.md](./02-architecture-and-database-schema.md)

---

## 0. Context Recovery Guide (Read First After Any Context Loss)

If you are resuming work on this project in a fresh conversation, read these 4 files in order:
1. `implementation/01-vision-product-and-gaps.md` — *Why* we are building this, every product rule, how we beat Chainmark, and all locked-in product decisions.
2. `implementation/02-system-architecture-and-data-model.md` — *How* the Next.js + Go + NeonDB + Redis/Asynq system is architected, the folder layout, full database schema, and queue topology.
3. `implementation/03-api-contracts-ai-scanner-and-integrations.md` — Exact Go REST endpoints, scoring engine, AI document/evidence pipelines, Go outside-in security scanner, and Slack/Jira/Email/Procurement integrations.
4. `implementation/04-roadmap-phases-and-progress-tracker.md` — Dated build phases, current progress checkboxes, env vars checklist, and session-by-session changelog.

**Hard Product Rule:** Build **zero dummy/fake features**. Every module listed below must be backed by real database persistence, real background jobs, real network/DNS/TLS checks, real AI extraction with citations, and real third-party webhooks/APIs.

---

## 1. First-Principles Product Definition

### What This Platform IS
Think of it as a **home inspection + live safety monitoring network for companies hiring vendors**.

When an enterprise (bank, hospital, SaaS company, government agency) buys software or services from external vendors, those vendors touch sensitive data and systems. Regulators hold the buyer legally responsible if a vendor gets hacked.

Instead of emailing static 300-question Excel spreadsheets once a year:
1. **Vendors fill out ONE standardized safety profile** and share it with every client who requests access.
2. **Clients apply their own custom Pass/Fail Policy** on top of those standard answers.
3. **Clients get immediate value even if a vendor never signs up**, via Private Vendor Pages, Trust Centre ingestion, and AI PDF Auto-Fill.
4. **Everyone connects into a living supply-chain graph**, exposing hidden 4th/5th-party bottlenecks ("concentration risk") and enabling rapid real-time response during global cyber outages/zero-days.

### What This Platform IS NOT
* **Not a contract-signing or billing/payment tool.** Sales negotiation, DocuSign contract signing, and vendor invoicing happen outside the platform. Our platform delivers the **Approved / Rejected / Conditional Approval** gate (and can fire webhooks to unlock procurement/payment tools once approved).
* **Not a generic broad GRC suite.** Focused sharply on **Vendor & Supply Chain Risk** (cybersecurity, data privacy, AI governance, operational resilience, financial/ESG add-ons).

---

## 2. Core Architectural Principles (Non-Negotiable Rules)

### Rule 1: Two-Layer Privacy Isolation ("Glass Overlay" Model)
A Client can **NEVER** edit a Vendor's official shared profile. Every vendor relationship strictly separates two layers:
* **Layer 1 — Official Shared Vendor Profile (Owned ONLY by the Vendor):**
  * Only verified employees of the Vendor organisation can edit these answers, documents, product overrides, and sub-supplier declarations.
  * Connected Clients have **read-only** access (only after the Vendor explicitly approves the connection).
* **Layer 2 — Private Client Connection Workspace (Owned ONLY by that Client):**
  * Every `Client <-> Vendor` connection has its own isolated private workspace.
  * Private client-uploaded PDFs, AI mapping runs from those PDFs, analyst notes, score overrides, custom private questions, remediation requests, and risk register entries live **exclusively** here.
  * Bank B can **never** see Bank A's uploaded PDFs, AI answers, notes, or risk overrides for the same Vendor.

### Rule 2: Two Distinct Vendor Onboarding Modes (Zero Accidental Spam)
When a Client adds a vendor, they explicitly choose one of two modes:
* **Mode A — Private Vendor Page (Silent / Internal Only):**
  * Creates a private vendor record scoped strictly to that Client's workspace.
  * **ZERO emails are sent to the vendor.** No invites, no merge prompts, no notifications.
  * Client can immediately upload PDFs, paste a public Trust Centre URL, run AI Auto-Fill, run outside-in domain scans, and set expiry reminders.
  * Later, if the vendor joins the network, the client can optionally link/upgrade the private page to the live network profile.
* **Mode B — Network Invite / Connect (Explicit Collaborative Mode):**
  * Only allowed for verified Client organisations, protected by Redis rate limits and cooldowns to prevent email bombing/spam.
  * Searches existing network organisations first; if found, sends a controlled connection request that the Vendor must explicitly **Approve** or **Decline/Block**.
  * If not found, sends a single clean invite email so the Vendor can claim their free account.

### Rule 3: Human-Confirmed Duplicate Merging ("Merge Requests")
* Automated matching (normalized legal names, work email domain match on invite acceptance, website redirect detection, official company IDs) **suggests** duplicates.
* **Never auto-merge blindly.** A human (Vendor admin or Platform admin) must confirm a **Merge Request** before combining two organisation records.

---

## 3. Complete Feature Set (All 9 Modules)

### Module 1: Multi-Tenant Orgs, Federated Hierarchies & Anti-Spam Auth
* One organisation can act as **Client**, **Vendor**, or **Both**.
* Users can belong to multiple orgs and switch seamlessly (`switch-org`).
* **Federated Parent / Sub-Entities:** Large groups (e.g., NHS trusts, holding companies, multi-entity enterprises) get rolled-up supplier visibility, central communications, and group-wide emergency threat broadcasts.
* Mandatory **TOTP MFA**, **Enterprise SAML/OIDC SSO**, granular RBAC (`owner`, `admin`, `analyst`, `viewer`), and customer **API keys**.

### Module 2: Standardized Framework, Smart Scoping & Product Overrides
* **11 Core Domains (A–K):** Governance, Certifications, HR Security, IT Operations, Software Development, Network & Cloud, Physical Security, Business Resilience, Supply Chain, Data Protection, Artificial Intelligence.
* **3 Add-on Domains (XA–XC):** Financial Risk, ESG, Government/Regulated Sector Security.
* **Versioned Control Bank** mapped to **ISO 27001, SOC 2, NIST CSF, NCSC CAF, DORA**.
* **All 7 Typed Control Formats:**
  1. `yes_compliant` ("Yes" passes)
  2. `no_compliant` ("No" passes)
  3. `yes_with_expiry_date` (auto-fails when certificate expires)
  4. `yes_with_past_date` (auto-fails if older than policy threshold, e.g., pen test > 12 months)
  5. `at_least` (numeric minimum, e.g., insurance cover)
  6. `at_max` (numeric maximum, e.g., critical patch SLA in days)
  7. `multiselect_at_max` (multi-choice constraint)
* **Smart Scoping:** ~8–12 upfront Yes/No routing questions automatically mark irrelevant control branches as `OutOfScope` / `ChildOutOfScope`.
* **Product-Level Inherit-and-Override:** Vendor fills out their Company Profile once; each added **Product** automatically inherits all Company answers and only overrides product-specific differences (data residency, AI training posture, sub-processors).
* **Optional Private Custom Questions (Differentiator):** Clients can attach private custom questions to any vendor connection without breaking the reusable core framework.

### Module 3: Custom Client Policies (Rulebooks)
* Clients create reusable Policies (e.g., `Tier 1 Critical`, `Tier 2 Standard`, `Tier 3 Low Risk`) specifying required controls and exact date/numeric thresholds.
* Decouples **data collection** (vendor answers once) from **risk appetite** (each client grades with their own strictness).

### Module 4: AI Cold-Start, Trust Centre Ingestion & Evidence Verification
* **Client-Uploaded Documents:** Private encrypted uploads + automated ClamAV virus scanning + 30-day expiry reminders.
* **Trust Centre Importer:** Parses public vendor Trust Centres (`trust.vendor.com`) into structured claims (certifications, SOC2/ISO/CAIQ/SIG availability, DPA, data residency, pen-test cadence, AI training posture).
* **AI Auto-Fill ("AI Mapping Runs"):** Chunks & indexes uploaded PDFs + Trust Centre data into `pgvector`, automatically populates the standardized Answer Set, extracts expiry dates, and attaches **exact page number + verbatim quote citations**.
* **AI Evidence Verifier:** Cross-checks every uploaded PDF for company-name match, expiry validity, and whether the text genuinely backs up the claimed answer.
* **AI Profile Summary & Review Agent:** Generates an executive plain-English risk summary and suggested review actions/remediations for human approval, with analyst feedback tracking.

### Module 5: Action Centre, Remediations, Risk Register & Boss Approval
* **Action Centre:** Single unified inbox per user/org showing assigned reviews, open remediations, emerging threats, review-sharing requests, and merge requests.
* **Control Reviews & Discussions:** Assign controls to analysts, approve/reject/override with expiry date, and chat directly on individual questions.
* **Remediation ("Fix It") Tracker:** Send conditional-approval repair tasks with due dates; track `open -> in_progress -> submitted -> verified -> closed`.
* **Risk Register:** Formal risk log with customizable `Likelihood × Impact` matrix, automatic/manual risk scoring, owners, notes, and lifecycle state.
* **Public "Boss Approval" Link:** Generates a time-limited, cryptographically signed public decision URL so a non-user executive (e.g., VP of Marketing) can review risk context, upload sign-off docs, and click **Approve / Reject**, permanently recording executive risk acceptance.

### Module 6: Multi-Hop Supply Chain Map & Concentration Risk
* Vendors declare their own critical sub-suppliers (4th parties) and map them to specific products.
* Recursive graph traversal (`You -> 3rd Party -> 4th Party -> 5th Party`) rendered as both an interactive **React Flow** graph and filterable table.
* **Concentration Risk Engine:** Automatically calculates systemic chokepoints (e.g., *"12 of your 40 critical vendors depend on Sub-Vendor X"*).

### Module 7: Real Automated Outside-In Security Scanner + Contradiction Engine
* Pure Go scheduled scanner inspecting every vendor's external assets (domains/IPs):
  * **HTTPS / TLS:** Certificate validity, expiry countdown, TLS version, weak ciphers.
  * **HTTP Security Headers:** HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy.
  * **Email & DNS Security:** SPF, DKIM, DMARC enforcement, CAA, DNSSEC, dangling CNAME checks.
  * **Open Critical Ports:** Safe bounded checks for accidentally exposed sensitive ports (SSH, RDP, MySQL, Postgres, Redis, MongoDB, Elasticsearch).
* **Automatic Contradiction Flagging (Differentiator):** Cross-references live scanner results against self-reported questionnaire answers (e.g., vendor claimed *"Email spoofing protection enabled"* while live DNS shows no DMARC → auto-flags `Contradiction Detected`).

### Module 8: Emerging Threats ("Fire Alarm")
* Platform admins or Federated parent orgs publish rapid-response alerts for major global vulnerabilities/outages (e.g., CrowdStrike, MOVEit, Log4j).
* Vendors submit status once (`Not Affected`, `Investigating`, `Affected`, `Fixed`) + short remediation note; all connected Clients immediately see real-time blast radius, critical-vendor exposure, and non-responder chase lists.

### Module 9: Communities, Peer Review Sharing, Insights & Audit Trail
* **Communities:** Industry cohorts (Finance, Healthcare, Public Sector, SaaS) with discussion posts and community risk signals.
* **Peer Review Sharing:** Controlled grant workflow allowing approved peers connected to the same vendor to share **analyst interpretations** (risks, notes, review outcomes) without ever exposing the vendor's raw answers or private PDFs.
* **Insights & Saved Queries:** Cross-vendor search across any control ID (*"List all active vendors without MFA or who train AI on customer data"*) + Executive Dashboards (Compliance %, Time-to-Reviewed, Risk Distribution).
* **Immutable Audit Trail & Automated Reminders:** Append-only history log recording every review, answer version, override, and boss sign-off; daily cron jobs sending 30-day certificate expiry warnings, overdue remediation nudges, and annual review reminders.

---

## 4. How We Differentiate (Filling Chainmark's 5 Real Gaps)

| # | Chainmark Weakness (From Research) | How Our Platform Beats It |
| :--- | :--- | :--- |
| **1** | **Unresponsive vendors stall onboarding** (empty dashboard until vendors join) | **Day-1 Cold-Start Engine:** Silent Private Vendor Page + Trust Centre Reader + AI PDF Auto-Fill with clickable page/quote citations delivers a scored report in ~2 minutes. |
| **2** | **Blind self-reported "data pipe"** (they don't verify answers) | **Dual Verification Engine:** AI checks PDFs for name/expiry/proof + Go outside scanner automatically flags contradictions between claims and live internet reality. |
| **3** | **Zero custom questions** (top G2/Capterra complaint) | **Hybrid Framework:** Keep core standardized network controls reusable, while letting Clients attach private custom questions per vendor connection. |
| **4** | **Weak integrations** (disconnected from daily workflows) | **Native Integrations Out of the Box:** Slack/Teams alerts, 2-way Jira/Linear ticket sync for remediations & risks, and signed Procurement/ERP webhooks on `vendor.approved`. |
| **5** | **Opaque £120k/yr sales-led entry** | **Self-Serve Product-Led Growth:** Clean transparent UX with an instant free hook (*"Drop 1 vendor PDF or Trust URL -> get an instant risk & scan report"*). |

---

## 5. Locked-In Decisions Log

| Date | Decision | Reasoning |
| :--- | :--- | :--- |
| `2026-12-27` | **Tech Stack = Option 2 (Next.js + Pure Go Backend + NeonDB + Redis/Asynq)** | User chose a pure Go backend for maximum API & concurrent scanning performance. Since BullMQ is Node-only, **Asynq** (Go's Redis-backed job queue) provides the exact same queue/retry/cron capabilities natively in Go. |
| `2026-12-27` | **Strict 2-Layer Privacy Isolation** | Clients must never overwrite a vendor's shared profile; client uploads, AI mapping runs, notes, and custom questions are strictly scoped to `connection_id`. |
| `2026-12-27` | **Silent Private Vendor Pages send ZERO emails** | Prevents accidental vendor spam and allows clients to perform private desk research freely before deciding to invite a vendor. |
| `2026-12-27` | **Verified Client Invites + Rate Limiting + Human-Confirmed Merges** | Prevents DDoS/spam email abuse and prevents catastrophic accidental merging of distinct companies. |
| `2026-12-27` | **Zero Dummy Features** | Every planned module—including AI citations, ClamAV scanning, Go TLS/DNS/port scanning, Jira/Slack sync, and immutable audit logs—will be built as real working functionality. |
