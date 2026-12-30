ALTER TABLE org_memberships ADD COLUMN notification_digest boolean NOT NULL DEFAULT false;

CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES org_memberships ON DELETE CASCADE,
  supplier boolean NOT NULL,
  destination text NOT NULL,
  title text NOT NULL,
  connection_id uuid REFERENCES connections ON DELETE CASCADE,
  task_id uuid REFERENCES remediation_requests ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  emailed_at timestamptz
);
CREATE INDEX notifications_inbox ON notifications(membership_id,id DESC);
CREATE UNIQUE INDEX notification_deadlines ON notifications(membership_id,task_id,destination)
  WHERE destination IN ('due','overdue');

CREATE FUNCTION cm_notify(recipient uuid, vendor boolean, dest text, label text,
                          conn uuid DEFAULT NULL, task uuid DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO notifications(membership_id,supplier,destination,title,connection_id,task_id)
  SELECT id,vendor,dest,left(label,240),conn,task FROM org_memberships WHERE org_id=recipient
  ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION cm_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  link connections%ROWTYPE;
  vendor boolean;
  target uuid;
BEGIN
  CASE TG_TABLE_NAME
  WHEN 'directory_enquiries' THEN
    IF TG_OP='INSERT' THEN
      PERFORM cm_notify(NEW.supplier_id,true,'enquiries','New '||NEW.kind||' enquiry from '||(SELECT name FROM organisations WHERE id=NEW.buyer_id));
    ELSIF NEW.status<>OLD.status THEN
      PERFORM cm_notify(NEW.buyer_id,false,'enquiries','Enquiry '||NEW.status||' by '||(SELECT name FROM organisations WHERE id=NEW.supplier_id));
    END IF;
  WHEN 'connections' THEN
    IF TG_OP='UPDATE' AND NEW.mode=OLD.mode AND NEW.supplier_org_id=OLD.supplier_org_id THEN RETURN NEW; END IF;
    IF NEW.mode='network_invited' THEN
      PERFORM cm_notify(NEW.supplier_org_id,true,'requests','Connection request from '||(SELECT name FROM organisations WHERE id=NEW.client_org_id),NEW.id);
    ELSIF NEW.mode IN ('network_connected','declined','blocked','revoked') THEN
      PERFORM cm_notify(NEW.client_org_id,false,'connections',(SELECT name FROM organisations WHERE id=NEW.supplier_org_id)||' · '||replace(NEW.mode,'network_',''),NEW.id);
    END IF;
  WHEN 'remediation_requests' THEN
    IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
    SELECT * INTO link FROM connections WHERE id=NEW.connection_id;
    IF link.mode='network_connected' THEN
      vendor := NEW.status NOT IN ('in_progress','submitted');
      PERFORM cm_notify(CASE WHEN vendor THEN link.supplier_org_id ELSE link.client_org_id END,vendor,'remediations',
        CASE NEW.status WHEN 'open' THEN 'New fix requested' WHEN 'in_progress' THEN 'Vendor started work' ELSE 'Fix '||NEW.status END||' · '||NEW.title,link.id,NEW.id);
    END IF;
  WHEN 'discussion_messages' THEN
    SELECT c.* INTO link FROM connections c JOIN discussions d ON d.connection_id=c.id WHERE d.id=NEW.discussion_id;
    IF link.mode='network_connected' THEN
      vendor := NEW.sender_org_id=link.client_org_id;
      PERFORM cm_notify(CASE WHEN vendor THEN link.supplier_org_id ELSE link.client_org_id END,vendor,'remediations',
        'New message from '||(SELECT name FROM organisations WHERE id=NEW.sender_org_id),link.id);
    END IF;
  WHEN 'business_approval_requests' THEN
    IF NEW.status<>OLD.status THEN
      PERFORM cm_notify((SELECT client_org_id FROM connections WHERE id=NEW.connection_id),false,'approval','Executive decision · '||NEW.status,NEW.connection_id);
    END IF;
  WHEN 'documents' THEN
    SELECT * INTO link FROM connections WHERE id=NEW.connection_id;
    IF link.client_org_id=NEW.owner_org_id THEN
      PERFORM cm_notify(NEW.owner_org_id,false,'docs','Evidence uploaded · '||NEW.file_name,link.id);
    END IF;
  WHEN 'emerging_threats' THEN
    FOR target IN SELECT DISTINCT supplier_org_id FROM connections WHERE client_org_id=NEW.created_by_org_id AND mode='network_connected' LOOP
      PERFORM cm_notify(target,true,'threats','New threat · '||NEW.title);
    END LOOP;
  WHEN 'emerging_threat_responses' THEN
    SELECT created_by_org_id INTO target FROM emerging_threats WHERE id=NEW.threat_id;
    IF EXISTS(SELECT FROM connections WHERE client_org_id=target AND supplier_org_id=NEW.supplier_org_id AND mode='network_connected') THEN
      PERFORM cm_notify(target,false,'threats','Threat response · '||replace(NEW.status,'_',' '));
    END IF;
  END CASE;
  RETURN NEW;
END $$;
CREATE TRIGGER activity AFTER INSERT OR UPDATE OF status ON directory_enquiries FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT OR UPDATE OF mode,supplier_org_id ON connections FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT OR UPDATE OF status ON remediation_requests FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT ON discussion_messages FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER UPDATE OF status ON business_approval_requests FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT ON documents FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT ON emerging_threats FOR EACH ROW EXECUTE FUNCTION cm_activity();
CREATE TRIGGER activity AFTER INSERT OR UPDATE ON emerging_threat_responses FOR EACH ROW EXECUTE FUNCTION cm_activity();
