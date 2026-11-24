import {createHash} from 'node:crypto';
import baseline from './pg-baseline-statements.json';
import model from './pg-production-schema.json';

/** Frozen canonical schema, not an introspection/import operation. Changing a
 * deployed baseline requires a new migration, never editing the applied file. */
export const POSTGRES_BASELINE=model;
export function productionNamespace(schema:string){
 if(schema!=='repaid'&&!/^repaid_integration_[a-f0-9]{24}$/.test(schema))throw Error('Explicit production or isolated application schema required');
 return '"'+schema+'"';
}
const identifier=(name:string)=>{if(!/^[a-z_][a-z_0-9]*$/.test(name))throw Error('Invalid frozen schema identifier');return '"'+name+'"';};
export const FOUNDATION_WRITABLE_TABLES=[
 'branches','users','user_permissions','sessions','login_attempts','settings','counters',
 'customers','customer_events','audit_logs','operation_receipts',
 'accounting_accounts','accounting_periods','accounting_journals','accounting_lines',
 'accounting_cutover','accounting_events','accounting_event_reviews','accounting_journal_voids',
] as const;

if(createHash('sha256').update(JSON.stringify(baseline.statements)).digest('hex')!=='92987ae4edfb6af19b6b17270d842f3bb3627da42eb39da30c56a0d460afe7ec')throw Error('Frozen native baseline changed; use a new versioned migration');
export const POSTGRES_BASELINE_IDENTITY=baseline.identity_sha256;
export function postgresBaselineStatements(namespace:string){const schema=productionNamespace(namespace);return baseline.statements.map(sql=>sql.replaceAll('"repaid".',schema+'.'));}

/** Unported modules cannot weaken source invariants through direct target DML.
 * A future reviewed migration must replace each fence with native guard parity. */
export function postgresFoundationFenceStatements(namespace:string){
 const schema=productionNamespace(namespace),writable=new Set<string>(FOUNDATION_WRITABLE_TABLES);
 const statements=[`CREATE FUNCTION ${schema}.repaid_unported_write_fence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$ BEGIN RAISE EXCEPTION 'Domain is not enabled for PostgreSQL writes until native invariant parity is accepted' USING ERRCODE='55000'; END $fn$`];
 for(const entity of model.tables)if(!writable.has(entity.name))statements.push(`CREATE TRIGGER repaid_unported_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${schema}.${identifier(entity.name)} FOR EACH STATEMENT EXECUTE FUNCTION ${schema}.repaid_unported_write_fence()`);
 statements.push(`CREATE FUNCTION ${schema}.repaid_customer_branch_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$ BEGIN IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN RAISE EXCEPTION 'Customer financial branch ownership requires a reviewed transfer' USING ERRCODE='23514'; END IF; RETURN NEW; END $fn$`);
 statements.push(`CREATE TRIGGER repaid_customer_branch BEFORE UPDATE ON ${schema}.customers FOR EACH ROW EXECUTE FUNCTION ${schema}.repaid_customer_branch_guard()`);
 statements.push(`CREATE FUNCTION ${schema}.repaid_audit_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$ BEGIN RAISE EXCEPTION 'Audit history is immutable' USING ERRCODE='23514'; END $fn$`);
 for(const name of ['audit_logs','customer_events'])statements.push(`CREATE TRIGGER repaid_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${schema}.${identifier(name)} FOR EACH STATEMENT EXECUTE FUNCTION ${schema}.repaid_audit_immutable()`);
 return statements;
}
export function productionSchemaCoverage(){
 const writable=new Set<string>(FOUNDATION_WRITABLE_TABLES);
 return {baseline_tables:model.tables.length,baseline_indexes:model.indexes.length,read_views:model.views.length,source_schema_sha256:model.sourceSchemaSha256,
  enabled_foundation_tables:[...FOUNDATION_WRITABLE_TABLES],fenced_tables:model.tables.filter(t=>!writable.has(t.name)).map(t=>t.name),
  native_guard_families:['ledger','durable_operations'],bank_native_production_parity:false,application_wide_ready:false};
}
