BEGIN;
CREATE TABLE directory_listings (
    supplier_id uuid PRIMARY KEY REFERENCES organisations ON DELETE CASCADE,
    visibility text NOT NULL CHECK (visibility IN ('private','limited','listed','unlisted')),
    description text NOT NULL, country text NOT NULL, category text NOT NULL,
    size_band text NOT NULL, regions text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE directory_shortlist (
    buyer_id uuid REFERENCES organisations ON DELETE CASCADE,
    supplier_id uuid REFERENCES directory_listings ON DELETE CASCADE,
    collection text NOT NULL,
    PRIMARY KEY (buyer_id,supplier_id)
);

CREATE TABLE directory_enquiries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    buyer_id uuid NOT NULL REFERENCES organisations ON DELETE CASCADE,
    supplier_id uuid NOT NULL REFERENCES directory_listings ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('contact','access')),
    message text NOT NULL, reply text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','blocked')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (buyer_id <> supplier_id)
);
CREATE UNIQUE INDEX directory_pending ON directory_enquiries(buyer_id,supplier_id,kind) WHERE status='pending';
CREATE INDEX directory_inbox ON directory_enquiries(supplier_id,created_at DESC);
CREATE INDEX directory_sent ON directory_enquiries(buyer_id,created_at DESC);
CREATE TABLE directory_views (
    supplier_id uuid REFERENCES directory_listings ON DELETE CASCADE,
    buyer_id uuid REFERENCES organisations ON DELETE CASCADE,
    PRIMARY KEY (supplier_id,buyer_id)
);
COMMIT;
