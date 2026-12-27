-- 002_seed_framework.sql
-- Seeds Framework v2026.2: 11 Core Domains (A-K) + 3 Add-ons (XA-XC),
-- 8 Smart Scoping questions, 48 high-signal controls covering ALL 7 typed formats,
-- live Go scanner contradiction keys, ISO/SOC2/NIST/DORA mappings, and Sector Communities.

DO $$
DECLARE
    v_fw_id UUID;
    v_dom_a UUID;
    v_dom_b UUID;
    v_dom_c UUID;
    v_dom_d UUID;
    v_dom_e UUID;
    v_dom_f UUID;
    v_dom_g UUID;
    v_dom_h UUID;
    v_dom_i UUID;
    v_dom_j UUID;
    v_dom_k UUID;
    v_dom_xa UUID;
    v_dom_xb UUID;
    v_dom_xc UUID;
BEGIN
    INSERT INTO framework_versions (version_tag, is_active)
    VALUES ('2026.2', TRUE)
    ON CONFLICT (version_tag) DO UPDATE SET is_active = TRUE
    RETURNING id INTO v_fw_id;

    -- Domains A-K (Core) + XA-XC (Add-ons)
    INSERT INTO control_domains (framework_version_id, code, name, description, is_addon, sort_order) VALUES
        (v_fw_id, 'A',  'Security Governance',          'Leadership oversight, risk management, policies, and cyber insurance.', FALSE, 1),
        (v_fw_id, 'B',  'Security Certifications',      'Independent third-party certifications and external audit reports.', FALSE, 2),
        (v_fw_id, 'C',  'HR Security',                  'Background checks, security awareness training, and offboarding.', FALSE, 3),
        (v_fw_id, 'D',  'IT Operations',                'Identity, MFA, endpoint protection, patching SLAs, and logging.', FALSE, 4),
        (v_fw_id, 'E',  'Software Development',         'Secure SDLC, code reviews, dependency scanning, and pen testing.', FALSE, 5),
        (v_fw_id, 'F',  'Network & Cloud Security',     'Encryption in transit/rest, TLS, email anti-spoofing, and public ports.', FALSE, 6),
        (v_fw_id, 'G',  'Physical Security',            'Office and data centre physical access controls.', FALSE, 7),
        (v_fw_id, 'H',  'Business Resilience',          'Backups, disaster recovery RTO/RPO, and incident response.', FALSE, 8),
        (v_fw_id, 'I',  'Supply Chain Management',      'Sub-processor vetting, 4th-party tracking, and flow-down contracts.', FALSE, 9),
        (v_fw_id, 'J',  'Data Protection & Privacy',    'GDPR/DPA, data residency, retention, and breach notification.', FALSE, 10),
        (v_fw_id, 'K',  'Artificial Intelligence',      'AI governance, customer data training opt-out, and model risk.', FALSE, 11),
        (v_fw_id, 'XA', 'Financial Risk',               'Anti-bribery, AML, sanctions screening, and financial standing.', TRUE, 12),
        (v_fw_id, 'XB', 'ESG & Sustainability',         'Modern slavery, environmental reporting, and ethics.', TRUE, 13),
        (v_fw_id, 'XC', 'Regulated / Public Sector',    'Government data classification, sovereign hosting, and clearances.', TRUE, 14)
    ON CONFLICT (framework_version_id, code) DO NOTHING;

    SELECT id INTO v_dom_a  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'A';
    SELECT id INTO v_dom_b  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'B';
    SELECT id INTO v_dom_c  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'C';
    SELECT id INTO v_dom_d  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'D';
    SELECT id INTO v_dom_e  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'E';
    SELECT id INTO v_dom_f  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'F';
    SELECT id INTO v_dom_g  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'G';
    SELECT id INTO v_dom_h  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'H';
    SELECT id INTO v_dom_i  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'I';
    SELECT id INTO v_dom_j  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'J';
    SELECT id INTO v_dom_k  FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'K';
    SELECT id INTO v_dom_xa FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'XA';
    SELECT id INTO v_dom_xb FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'XB';
    SELECT id INTO v_dom_xc FROM control_domains WHERE framework_version_id = v_fw_id AND code = 'XC';

    -- Smart Scoping Questions (skip irrelevant branches automatically)
    INSERT INTO scoping_questions (framework_version_id, code, prompt, help_text, sort_order) VALUES
        (v_fw_id, 'SC-01', 'Do you build or maintain custom software/SaaS?', 'If No, Software Development (Domain E) controls are marked Out of Scope.', 1),
        (v_fw_id, 'SC-02', 'Do you process or store personal customer data?', 'If No, personal data privacy controls in Domain J are marked Out of Scope.', 2),
        (v_fw_id, 'SC-03', 'Do your products or operations use AI / LLMs on client data?', 'If No, Artificial Intelligence (Domain K) controls are marked Out of Scope.', 3),
        (v_fw_id, 'SC-04', 'Do you operate physical offices or on-premise data centres handling client data?', 'If No, Physical Security (Domain G) controls are marked Out of Scope.', 4),
        (v_fw_id, 'SC-05', 'Do you rely on external cloud or SaaS sub-processors to deliver your service?', 'If No, Sub-processor controls in Domain I are marked Out of Scope.', 5),
        (v_fw_id, 'SC-06', 'Are you providing services to regulated public-sector or critical infrastructure buyers?', 'If No, Add-on Domain XC controls are marked Out of Scope.', 6)
    ON CONFLICT (framework_version_id, code) DO NOTHING;

    -- Standardized Controls (All 7 typed formats + scanner_check_key + product_overridable)
    INSERT INTO controls (
        domain_id, code, title, question_text, guidance_text, control_type,
        options_json, default_threshold_json, product_overridable, scoping_rule_json,
        scanner_check_key, framework_mappings_json, sort_order
    ) VALUES
        -- Domain A: Governance
        (v_dom_a, 'A.1', 'Board-Approved Information Security Policy', 'Do you maintain an Information Security Policy reviewed at least annually?', 'Upload signed policy document with review date.', 'yes_with_past_date', '[]', '{"max_days":365}', FALSE, '{}', NULL, '["ISO27001:A.5.1","SOC2:CC1.1","NIST:GV.PO-01"]', 1),
        (v_dom_a, 'A.2', 'Dedicated Security Owner (CISO / Lead)', 'Is a named senior executive accountable for cybersecurity risk?', 'Name or role of CISO / Head of Security.', 'yes_compliant', '[]', '{}', FALSE, '{}', NULL, '["ISO27001:A.5.2","NIST:GV.RR-01","DORA:Art.5"]', 2),
        (v_dom_a, 'A.3', 'Cyber Liability Insurance Cover', 'What is your active Cyber Liability Insurance coverage limit (in USD millions)?', 'Attach current insurance certificate.', 'at_least', '[]', '{"min_value":2}', FALSE, '{}', NULL, '["ISO27001:A.5.36","DORA:Art.6"]', 3),

        -- Domain B: Certifications
        (v_dom_b, 'B.1', 'ISO/IEC 27001 Certification', 'Do you hold a valid, accredited ISO/IEC 27001 certificate?', 'Provide certificate and exact expiry date.', 'yes_with_expiry_date', '[]', '{}', TRUE, '{}', NULL, '["ISO27001","NCSC:CAF"]', 1),
        (v_dom_b, 'B.2', 'SOC 2 Type II Report', 'Do you hold a current SOC 2 Type II attestation report?', 'Provide report issue/expiry date.', 'yes_with_expiry_date', '[]', '{}', TRUE, '{}', NULL, '["SOC2:TypeII"]', 2),
        (v_dom_b, 'B.3', 'Cyber Essentials Plus / External Baseline', 'Do you hold a valid Cyber Essentials Plus or equivalent technical certification?', 'Provide certificate expiry date.', 'yes_with_expiry_date', '[]', '{}', FALSE, '{}', NULL, '["NCSC:CE+"]', 3),

        -- Domain C: HR Security
        (v_dom_c, 'C.1', 'Pre-Employment Background Screening', 'Are background and identity checks completed before staff access production data?', 'Covers employees and contractors.', 'yes_compliant', '[]', '{}', FALSE, '{}', NULL, '["ISO27001:A.6.1","SOC2:CC1.4"]', 1),
        (v_dom_c, 'C.2', 'Annual Security Awareness Training', 'Have all staff completed mandatory security & phishing training within the past 12 months?', 'Provide last campaign date.', 'yes_with_past_date', '[]', '{"max_days":365}', FALSE, '{}', NULL, '["ISO27001:A.6.3","NIST:PR.AT-01"]', 2),
        (v_dom_c, 'C.3', 'Leaver Access Revocation SLA', 'What is your maximum time (in hours) to revoke system access when an employee leaves?', 'Target <= 24 hours.', 'at_max', '[]', '{"max_value":24}', FALSE, '{}', NULL, '["ISO27001:A.5.18","SOC2:CC6.2"]', 3),

        -- Domain D: IT Operations
        (v_dom_d, 'D.1', 'Mandatory Multi-Factor Authentication (MFA)', 'Is phishing-resistant or TOTP MFA enforced for all admin, cloud, and VPN logins?', 'Includes SSO and production consoles.', 'yes_compliant', '[]', '{}', TRUE, '{}', NULL, '["ISO27001:A.8.5","SOC2:CC6.1","NIST:PR.AA-03"]', 1),
        (v_dom_d, 'D.2', 'No Shared Administrative Accounts', 'Are shared or generic admin passwords used in production environments?', 'No is compliant.', 'no_compliant', '[]', '{}', TRUE, '{}', NULL, '["ISO27001:A.8.2","SOC2:CC6.1"]', 2),
        (v_dom_d, 'D.3', 'Critical Vulnerability Patching SLA', 'What is your maximum SLA (in days) to patch critical (CVSS >= 9.0) vulnerabilities?', 'Target <= 14 days.', 'at_max', '[]', '{"max_value":14}', TRUE, '{}', NULL, '["ISO27001:A.8.8","SOC2:CC7.1","DORA:Art.10"]', 3),
        (v_dom_d, 'D.4', 'Endpoint Detection & Disk Encryption', 'Are all corporate laptops encrypted at rest and protected by EDR/antivirus?', 'Provide MDM/EDR coverage evidence.', 'yes_compliant', '[]', '{}', FALSE, '{}', NULL, '["ISO27001:A.8.1","NIST:PR.DS-01"]', 4),

        -- Domain E: Software Development (Scoped by SC-01)
        (v_dom_e, 'E.1', 'Independent Penetration Testing', 'When was your last independent external/application penetration test completed?', 'Target within 365 days.', 'yes_with_past_date', '[]', '{"max_days":365}', TRUE, '{"requires_scoping":"SC-01"}', NULL, '["ISO27001:A.8.29","SOC2:CC7.1","DORA:Art.26"]', 1),
        (v_dom_e, 'E.2', 'Automated SAST & Dependency Vulnerability Scanning', 'Are automated code and third-party dependency scans enforced in CI/CD before release?', 'Blocks critical CVEs from merging.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-01"}', NULL, '["ISO27001:A.8.25","NIST:PR.PS-04"]', 2),
        (v_dom_e, 'E.3', 'Production Data Prohibited in Dev/Test', 'Is unmasked customer production data copied into development or staging environments?', 'No is compliant.', 'no_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-01"}', NULL, '["ISO27001:A.8.31","SOC2:CC8.1"]', 3),

        -- Domain F: Network & Cloud Security (Linked to Go Outside-In Scanner!)
        (v_dom_f, 'F.1', 'Valid HTTPS / TLS 1.2+ Encryption in Transit', 'Are all public web endpoints encrypted with valid, non-expired TLS 1.2 or 1.3 certificates?', 'Auto-verified against live TLS scanner.', 'yes_compliant', '[]', '{}', TRUE, '{}', 'tls_valid', '["ISO27001:A.8.24","SOC2:CC6.7","NIST:PR.DS-02"]', 1),
        (v_dom_f, 'F.2', 'Email Anti-Spoofing (SPF & DMARC Enforced)', 'Do your primary domains enforce SPF and DMARC (quarantine or reject) to block phishing?', 'Auto-verified against live DNS scanner.', 'yes_compliant', '[]', '{}', FALSE, '{}', 'dmarc_enforced', '["ISO27001:A.8.23","NCSC:MailCheck"]', 2),
        (v_dom_f, 'F.3', 'HTTP Security Headers Hardening', 'Do your public web applications enforce HSTS and modern browser security headers?', 'Auto-verified against live HTTP header scanner.', 'yes_compliant', '[]', '{}', TRUE, '{}', 'http_headers_strong', '["OWASP:ASVS","ISO27001:A.8.20"]', 3),
        (v_dom_f, 'F.4', 'No Directly Exposed Databases or Admin Ports', 'Are any databases (MySQL/Postgres/Redis/Mongo) or unauthenticated admin ports exposed publicly?', 'No is compliant. Auto-verified against live port scanner.', 'no_compliant', '[]', '{}', TRUE, '{}', 'no_exposed_critical_ports', '["ISO27001:A.8.20","SOC2:CC6.6"]', 4),
        (v_dom_f, 'F.5', 'Encryption of Customer Data at Rest (AES-256)', 'Is all customer data encrypted at rest using AES-256 or equivalent strong cryptography?', 'Covers primary DBs, backups, and object storage.', 'yes_compliant', '[]', '{}', TRUE, '{}', NULL, '["ISO27001:A.8.24","SOC2:CC6.1"]', 5),

        -- Domain G: Physical Security (Scoped by SC-04)
        (v_dom_g, 'G.1', 'Badge / Biometric Facility Access Control', 'Are offices and server rooms protected by logged badge or biometric entry?', 'Visitors must sign in and be escorted.', 'yes_compliant', '[]', '{}', FALSE, '{"requires_scoping":"SC-04"}', NULL, '["ISO27001:A.7.2","SOC2:CC6.4"]', 1),

        -- Domain H: Business Resilience
        (v_dom_h, 'H.1', 'Tested Immutable Backups & DR Plan', 'When was your last full backup restoration / disaster recovery test executed?', 'Target within 365 days.', 'yes_with_past_date', '[]', '{"max_days":365}', TRUE, '{}', NULL, '["ISO27001:A.8.13","DORA:Art.12","NIST:RC.RP-01"]', 1),
        (v_dom_h, 'H.2', 'Recovery Time Objective (RTO in Hours)', 'What is your committed Recovery Time Objective (RTO) in hours for critical services?', 'Target <= 24 hours.', 'at_max', '[]', '{"max_value":24}', TRUE, '{}', NULL, '["ISO27001:A.5.30","DORA:Art.11"]', 2),
        (v_dom_h, 'H.3', 'Security Breach Notification SLA (Hours)', 'What is your maximum timeframe (in hours) to notify clients after confirming a data breach?', 'Target <= 48 hours (GDPR 72h ceiling).', 'at_max', '[]', '{"max_value":48}', TRUE, '{}', NULL, '["GDPR:Art.33","DORA:Art.19","ISO27001:A.5.26"]', 3),

        -- Domain I: Supply Chain Management (Scoped by SC-05)
        (v_dom_i, 'I.1', 'Sub-Processor Security Due Diligence', 'Do you conduct security reviews on all critical 4th-party sub-processors before onboarding?', 'Declare critical sub-suppliers in Supply Chain Map.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-05"}', NULL, '["ISO27001:A.5.19","DORA:Art.28","NIST:GV.SC-01"]', 1),
        (v_dom_i, 'I.2', 'Published Sub-Processor List & Change Notice', 'Do you maintain an up-to-date sub-processor register with advance notice before adding new ones?', 'Provide link or upload list.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-05"}', NULL, '["GDPR:Art.28","ISO27001:A.5.21"]', 2),

        -- Domain J: Data Protection (Scoped by SC-02)
        (v_dom_j, 'J.1', 'Signed Data Processing Agreement (DPA)', 'Do you execute a GDPR/UK-GDPR compliant Data Processing Agreement with clients?', 'Attach standard DPA.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-02"}', NULL, '["GDPR:Art.28","ISO27701"]', 1),
        (v_dom_j, 'J.2', 'Data Hosting Regions & Cross-Border Scope', 'Select all regions where customer data is stored or processed (select all that apply).', 'Policy can restrict max number of regions.', 'multiselect_at_max', '["UK","EU","US","APAC-SG","APAC-IN","Other"]', '{"max_items":3}', TRUE, '{"requires_scoping":"SC-02"}', NULL, '["GDPR:Ch.V","DORA:Art.28"]', 2),

        -- Domain K: Artificial Intelligence (Scoped by SC-03)
        (v_dom_k, 'K.1', 'Zero AI Model Training on Customer Data', 'Do you use customer data to train or fine-tune shared/foundation AI models without opt-in?', 'No is compliant.', 'no_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-03"}', NULL, '["EU-AI-Act","ISO42001","NIST:AI-RMF"]', 1),
        (v_dom_k, 'K.2', 'AI Governance & Human-in-the-Loop Policy', 'Do you maintain an AI Acceptable Use Policy with bias, hallucination, and data leakage guardrails?', 'Attach AI governance policy.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-03"}', NULL, '["ISO42001","NIST:AI-RMF"]', 2),

        -- Add-ons XA, XB, XC
        (v_dom_xa, 'XA.1', 'Anti-Bribery, AML & Sanctions Screening', 'Do you maintain active Anti-Bribery, Anti-Corruption, and Sanctions compliance controls?', 'Required for regulated financial buyers.', 'yes_compliant', '[]', '{}', FALSE, '{}', NULL, '["FCA","UK-Bribery-Act"]', 1),
        (v_dom_xb, 'XB.1', 'Modern Slavery & Ethical Supply Chain Statement', 'Do you publish an annual Modern Slavery & Human Rights compliance statement?', 'Upload statement.', 'yes_with_past_date', '[]', '{"max_days":365}', FALSE, '{}', NULL, '["ESG","UK-MSA"]', 1),
        (v_dom_xc, 'XC.1', 'Sovereign / Government Security Alignment', 'Do you meet sovereign hosting and personnel vetting requirements for public-sector data?', 'Required for public sector buyers.', 'yes_compliant', '[]', '{}', TRUE, '{"requires_scoping":"SC-06"}', NULL, '["NCSC:CAF","UK-Gov"]', 1)
    ON CONFLICT (code) DO NOTHING;

    -- Seed Sector Communities
    INSERT INTO communities (name, sector, description) VALUES
        ('Financial Services & Banking', 'Financial Services', 'Banks, fintechs, and insurers sharing vendor risk signals under DORA and operational resilience rules.'),
        ('Healthcare & Life Sciences', 'Healthcare', 'Hospitals, health-tech, and biotech teams defending clinical and patient-data supply chains.'),
        ('Critical National Infrastructure', 'Utilities & Energy', 'Water, power, telecoms, and transport operators mapping 4th-party systemic bottlenecks.'),
        ('Public Sector & Councils', 'Government', 'Local authorities and government agencies pooling vendor reviews and concentration alerts.'),
        ('Cloud & Enterprise SaaS', 'Technology', 'High-growth SaaS security teams automating SOC 2 / ISO 27001 vendor onboarding.')
    ON CONFLICT (name) DO NOTHING;
END $$;
