import {postgresRelation} from './postgres-auth';

/** The bridge keeps a separately stored ledger current until all financial
 * writers can move together. Legacy proofs and business documents stay intact. */
export function postgresBooksStatements(schema: string) {
 const q = (name: string) => postgresRelation(schema, name);
 const entries = q('book_entries');
 const lines = q('book_lines');
 const journals = q('accounting_journals');
 const journalLines = q('accounting_lines');
 const headerFields = 'journal_id,sequence,branch_id,period_id,entry_date,currency,source_type,source_id,source_key,memo,posted_by,posted_at,legacy_digest,reversal_of';
 const lineFields = 'journal_id,position,source_line_id,account_code,amount,memo,customer_id,supplier_id,employee_id,part_id,bank_account_id';
 const headerValues = (j: string) => `${j}.id,${j}.posted_sequence,${j}.branch_id,${j}.period_id,${j}.posting_date::date,'IRR'::text COLLATE "C",${j}.source_type,${j}.source_id,${j}.event_key,${j}.memo,${j}.posted_by,${j}.posted_at::timestamptz,${j}.digest,${j}.reversal_of`;
 const lineValues = 'l.journal_id,l.position,l.id,l.account_code,l.debit-l.credit,l.memo,l.customer_id,l.supplier_id,l.employee_id,l.part_id,l.bank_account_id';
 return [
  `CREATE TABLE ${entries} (
   journal_id bigint PRIMARY KEY,
   sequence bigint NOT NULL UNIQUE CHECK (sequence > 0),
   branch_id bigint NOT NULL,
   period_id bigint NOT NULL,
   entry_date date NOT NULL,
   currency text COLLATE "C" NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
   source_type text COLLATE "C" NOT NULL,
   source_id text COLLATE "C" NOT NULL,
   source_key text COLLATE "C" NOT NULL UNIQUE,
   memo text COLLATE "C" NOT NULL,
   posted_by bigint NOT NULL,
   posted_at timestamptz NOT NULL,
   legacy_digest text COLLATE "C" NOT NULL CHECK (legacy_digest ~ '^[0-9a-f]{64}$'),
   reversal_of bigint UNIQUE REFERENCES ${entries}(journal_id) DEFERRABLE INITIALLY DEFERRED,
   CHECK (reversal_of IS NULL OR reversal_of <> journal_id)
  )`,
  `CREATE TABLE ${lines} (
   journal_id bigint NOT NULL REFERENCES ${entries}(journal_id) DEFERRABLE INITIALLY DEFERRED,
   position bigint NOT NULL CHECK (position >= 0),
   source_line_id bigint NOT NULL UNIQUE,
   account_code text COLLATE "C" NOT NULL,
   amount bigint NOT NULL CHECK (amount >= -9007199254740991 AND amount <= 9007199254740991 AND amount <> 0),
   memo text COLLATE "C" NOT NULL,
   customer_id bigint,
   supplier_id bigint,
   employee_id bigint,
   part_id bigint,
   bank_account_id bigint,
   PRIMARY KEY (journal_id, position)
  )`,
  `CREATE INDEX book_entries_branch_date ON ${entries}(branch_id, entry_date, journal_id)`,
  `CREATE INDEX book_entries_date ON ${entries}(entry_date, journal_id)`,
  `CREATE INDEX book_lines_account ON ${lines}(account_code, journal_id)`,
  `LOCK TABLE ${journals}, ${journalLines} IN SHARE ROW EXCLUSIVE MODE`,
  `CREATE FUNCTION ${q('book_guard')}() RETURNS trigger
   LANGUAGE plpgsql SET search_path=pg_catalog AS $book$
   BEGIN
    IF TG_OP <> 'INSERT' OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=TG_RELID)) THEN
     RAISE EXCEPTION 'Posted books are append-only and require the posting authority' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='book_lines' AND EXISTS (SELECT 1 FROM ${entries} WHERE journal_id=NEW.journal_id) THEN
     RAISE EXCEPTION 'Book entry is already sealed' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
   END $book$`,
  ...[entries, lines].flatMap(table => [
   `CREATE TRIGGER book_guard BEFORE INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${q('book_guard')}()`,
   `CREATE TRIGGER book_no_truncate BEFORE TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION ${q('book_guard')}()`,
  ]),
  `CREATE FUNCTION ${q('book_capture_posting')}() RETURNS trigger
   LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $book$
   BEGIN
    IF TG_RELID <> '${journals}'::regclass OR TG_OP <> 'UPDATE' THEN
     RAISE EXCEPTION 'Invalid posting trigger source' USING ERRCODE='23514';
    END IF;
    IF OLD.state <> 'draft' OR NEW.state <> 'posted' THEN
     RAISE EXCEPTION 'Invalid posting transition' USING ERRCODE='23514';
    END IF;
    INSERT INTO ${lines}(${lineFields})
     SELECT ${lineValues} FROM ${journalLines} l WHERE l.journal_id=NEW.id;
    INSERT INTO ${entries}(${headerFields}) VALUES (${headerValues('NEW')});
    RETURN NULL;
   END $book$`,
  `REVOKE EXECUTE ON FUNCTION ${q('book_capture_posting')}() FROM PUBLIC`,
  `CREATE TRIGGER book_capture_posting AFTER UPDATE ON ${journals}
   FOR EACH ROW WHEN (OLD.state='draft' AND NEW.state='posted')
   EXECUTE FUNCTION ${q('book_capture_posting')}()`,
  `CREATE FUNCTION ${q('book_verify_balance')}() RETURNS trigger
   LANGUAGE plpgsql SET search_path=pg_catalog AS $book$
   BEGIN
    IF NOT EXISTS (SELECT 1 FROM ${lines} WHERE journal_id=NEW.journal_id
                   GROUP BY journal_id HAVING count(*) >= 2 AND sum(amount)=0) THEN
     RAISE EXCEPTION 'Book entry must balance' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
   END $book$`,
  `CREATE CONSTRAINT TRIGGER book_verify_balance AFTER INSERT ON ${entries}
   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${q('book_verify_balance')}()`,
  `CREATE VIEW ${q('book_import_differences')} AS
    WITH posted(${headerFields}) AS (
     SELECT ${headerValues('j')} FROM ${journals} j WHERE j.state IN ('posted','reversed')
    ), source_lines(${lineFields}) AS (
     SELECT ${lineValues} FROM ${journalLines} l JOIN posted p ON p.journal_id=l.journal_id
    )
    SELECT COALESCE(p.journal_id,b.journal_id) AS journal_id,'header'::text AS reason
    FROM posted p FULL JOIN ${entries} b USING (journal_id)
    WHERE p IS DISTINCT FROM b
    UNION ALL
    SELECT COALESCE(p.journal_id,b.journal_id),'line'
    FROM source_lines p FULL JOIN ${lines} b USING (journal_id,position)
    WHERE p IS DISTINCT FROM b
    UNION ALL
    SELECT e.journal_id,'balance'
    FROM ${entries} e LEFT JOIN ${lines} l USING (journal_id)
    GROUP BY e.journal_id HAVING count(l.position)<2 OR sum(l.amount)<>0`,
  `INSERT INTO ${lines}(${lineFields})
   SELECT ${lineValues} FROM ${journalLines} l JOIN ${journals} j ON j.id=l.journal_id
   WHERE j.state IN ('posted','reversed')`,
  `INSERT INTO ${entries}(${headerFields})
   SELECT ${headerValues('j')} FROM ${journals} j WHERE j.state IN ('posted','reversed')`,
 ];
}
