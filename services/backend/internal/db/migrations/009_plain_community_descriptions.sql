-- Says in plain words who each industry group is for. Descriptions that someone
-- has already changed stay as they are. Nothing in the app depends on this.
UPDATE communities c SET description = t.plain
FROM (VALUES
    ('Financial Services & Banking', 'Banks, fintechs, and insurers sharing vendor risk signals under DORA and operational resilience rules.', 'Banks, payment companies and insurers. Share warnings about vendors and outages.'),
    ('Healthcare & Life Sciences', 'Hospitals, health-tech, and biotech teams defending clinical and patient-data supply chains.', 'Hospitals, health software and biotech companies. Share warnings that affect patients and their data.'),
    ('Critical National Infrastructure', 'Water, power, telecoms, and transport operators mapping 4th-party systemic bottlenecks.', 'Water, power, phone and transport companies. Share warnings about suppliers many of you depend on.'),
    ('Public Sector & Councils', 'Local authorities and government agencies pooling vendor reviews and concentration alerts.', 'Councils and government offices. Share what you learn about the vendors you have in common.'),
    ('Cloud & Enterprise SaaS', 'High-growth SaaS security teams automating SOC 2 / ISO 27001 vendor onboarding.', 'Software and cloud companies. Share how you check vendors and what goes wrong.')
) AS t(name, seeded, plain)
WHERE c.name = t.name AND c.description = t.seeded;
