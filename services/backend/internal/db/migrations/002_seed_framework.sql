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
