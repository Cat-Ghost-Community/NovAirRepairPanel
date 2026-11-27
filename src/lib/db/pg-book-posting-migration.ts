import {postgresRelation} from './postgres-auth';

export function postgresBookPostingStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const entries=q('book_entries'),lines=q('book_lines'),journals=q('accounting_journals');
 const signature=`${q('book_commit_posting')}(bigint,bigint,text,bigint,text,text,text)`;
 return [
  `DROP TRIGGER book_capture_posting ON ${journals}`,
  `DROP FUNCTION ${q('book_capture_posting')}()`,
  `CREATE INDEX book_lines_bank_control ON ${lines}(bank_account_id,journal_id)
    WHERE account_code='1020' AND bank_account_id IS NOT NULL`,
  `CREATE FUNCTION ${q('book_require_posting')}() RETURNS trigger
   LANGUAGE plpgsql SET search_path=pg_catalog AS $book$
   BEGIN
    IF NOT EXISTS(
     SELECT 1 FROM ${entries} e WHERE e.journal_id=NEW.id
     AND (e.sequence,e.branch_id,e.period_id,e.entry_date,e.source_type,e.source_id,e.source_key,e.memo,e.posted_by,e.posted_at,e.legacy_digest,e.reversal_of)
         IS NOT DISTINCT FROM
         (NEW.posted_sequence,NEW.branch_id,NEW.period_id,NEW.posting_date::date,NEW.source_type,NEW.source_id,NEW.event_key,NEW.memo,NEW.posted_by,NEW.posted_at::timestamptz,NEW.digest,NEW.reversal_of)
    ) THEN
     RAISE EXCEPTION 'Journal cannot be finalized without an authoritative book entry' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
   END $book$`,
  `CREATE TRIGGER book_require_posting BEFORE UPDATE ON ${journals}
   FOR EACH ROW WHEN (OLD.state='draft' AND NEW.state='posted')
   EXECUTE FUNCTION ${q('book_require_posting')}()`,
  `CREATE FUNCTION ${q('book_commit_posting')}(
    journal bigint, actor bigint, posted_at_text text, expected_sequence bigint,
    expected_previous text, proof text, expected_request text
   ) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $book$
   DECLARE source ${journals}%ROWTYPE;
    head_sequence bigint;
    head_digest text;
    canonical_digest text;
   BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('${schema}'),19204301);
    SELECT * INTO STRICT source FROM ${journals} WHERE id=journal FOR UPDATE;
    IF source.state<>'draft' OR source.request_hash IS DISTINCT FROM expected_request
       OR EXISTS(SELECT 1 FROM ${q('accounting_journal_voids')} v WHERE v.journal_id=journal) THEN
     RAISE EXCEPTION 'Posting requires the current unvoided draft' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM ${q('users')} u WHERE u.id=actor AND u.is_active=1
      AND (u.role IN ('owner','admin') OR u.branch_id=source.branch_id)) THEN
     RAISE EXCEPTION 'Posting requires a current actor for the branch' USING ERRCODE='23514';
    END IF;
    IF source.source_type NOT IN ('manual','opening','journal_reversal') AND NOT EXISTS(
      SELECT 1 FROM ${q('accounting_event_reviews')} r JOIN ${q('accounting_events')} e ON e.id=r.event_id
      WHERE r.journal_id=journal AND e.branch_id=source.branch_id
      AND ((source.source_type='financial_event' AND source.source_id=e.id::text)
        OR (source.source_type=e.source_type AND source.source_id=e.source_id))
    ) THEN
     RAISE EXCEPTION 'Posting requires the recorded source review' USING ERRCODE='23514';
    END IF;
    SELECT sequence,legacy_digest INTO head_sequence,head_digest FROM ${entries} ORDER BY sequence DESC LIMIT 1;
    IF expected_sequence IS DISTINCT FROM COALESCE(head_sequence,0)+1
       OR expected_previous IS DISTINCT FROM COALESCE(head_digest,'') THEN
     RAISE EXCEPTION 'Posting proof does not extend the current book' USING ERRCODE='23514';
    END IF;
    SELECT encode(sha256(convert_to(row_to_json(evidence)::text,'UTF8')),'hex') INTO canonical_digest
    FROM (
     SELECT source.id,source.branch_id,source.period_id,source.posting_date,source.source_type,source.source_id,
      source.event_key,source.memo,source.request_hash,source.created_by,actor AS posted_by,posted_at_text AS posted_at,
      expected_sequence AS posted_sequence,expected_previous AS previous_hash,source.reversal_of,
      (SELECT COALESCE(array_to_json(array_agg(row_to_json(line) ORDER BY line.position)),'[]'::json)
       FROM (SELECT l.position,l.account_code,l.debit,l.credit,l.memo,l.customer_id,l.supplier_id,l.employee_id,l.part_id,l.bank_account_id
             FROM ${q('accounting_lines')} l WHERE l.journal_id=journal) line) AS lines
    ) evidence;
    IF proof IS DISTINCT FROM canonical_digest THEN
     RAISE EXCEPTION 'Posting proof differs from the authoritative draft' USING ERRCODE='23514';
    END IF;
    INSERT INTO ${lines}(journal_id,position,source_line_id,account_code,amount,memo,customer_id,supplier_id,employee_id,part_id,bank_account_id)
    SELECT l.journal_id,l.position,l.id,l.account_code,l.debit-l.credit,l.memo,l.customer_id,l.supplier_id,l.employee_id,l.part_id,l.bank_account_id
    FROM ${q('accounting_lines')} l WHERE l.journal_id=journal;
    INSERT INTO ${entries}(journal_id,sequence,branch_id,period_id,entry_date,currency,source_type,source_id,source_key,memo,posted_by,posted_at,legacy_digest,reversal_of)
    VALUES(journal,expected_sequence,source.branch_id,source.period_id,source.posting_date::date,'IRR',source.source_type,source.source_id,source.event_key,source.memo,actor,posted_at_text::timestamptz,proof,source.reversal_of);
    UPDATE ${journals} SET state='posted',posted_by=actor,posted_at=posted_at_text,posted_sequence=expected_sequence,
     previous_hash=expected_previous,digest=proof WHERE id=journal;
   END $book$`,
  `REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC`,
 ];
}
