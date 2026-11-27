import {postgresRelation} from './postgres-auth';
import type {PostgresDatabase} from './postgres';

// Frozen M46 role order. An administrative role can only be primary.
const staff="ARRAY['manager','repair_manager','reception','accountant','technician','inventory','sales']::text[]";
const priority="ARRAY['owner','admin','manager','repair_manager','reception','accountant','technician','inventory','sales']::text[]";

const guards = [
 'pg_appointment_guard','pg_financial_setup_guard','pg_notice_from_audit','pg_physical_return_guard',
 'pg_repair_assignment_notification_router','pg_repair_assignment_update','pg_repair_cancellation_guard',
 'pg_repair_work_command_guard','pg_repair_work_status_router','pg_repair_work_ticket_router','pg_repair_work_time_router',
 'pg_service_credit_guard','repaid_customer_finance_guard','repaid_delivery_command_guard','repaid_delivery_request_guard',
 'repaid_estimate_guard','repaid_managed_case_guard','repaid_managed_notice','repaid_payroll_guard','repaid_pos_item_guard',
 'repaid_pos_sale_guard','repaid_repair_attachment_guard','repaid_repair_group_cash_guard','repaid_repair_item_guard',
 'repaid_report_guard','repaid_serial_guard','repaid_supplier_list_guard','repaid_tracking_guard','repaid_transfer_commit','repaid_transfer_guard',
] as const;

const membership=(role:string,list:string)=>`(${role} IN (${list}) OR ${role.replace(/role$/,'additional_roles')} && ARRAY[${list}]::text[])`;
// Accepts only internally generated SQL with literal role lists.
export function postgresMultiRolePermissionSql(source:string){
 return source.replace(/\b((?:[a-z_]+\.)?role)\s+IN\s+\(((?:'[a-z_]+'\s*,\s*)*'[a-z_]+')\)/g,(match,role:string,list:string)=>
  /'(?!owner'|admin')[a-z_]+'/.test(list)?membership(role,list):match);
}

export function postgresMultiRoleTechnicianRestrictionSql(source:string){
 return source.replace(/\b([a-z_]+)\.role='technician'/g,(primary,alias:string)=>
  `(${primary} OR ${alias}.role='accountant' AND 'technician'=ANY(${alias}.additional_roles))`);
}

/** Extend positive role grants while preserving historical guard definitions. */
export function postgresMultiRoleGuardBody(name:string,source:string){
 if(!(guards as readonly string[]).includes(name))return source;
 let body=postgresMultiRolePermissionSql(source);
 if(name==='pg_notice_from_audit')body=body.replace("u.role=ANY(string_to_array(rule.roles,','))","(u.role=ANY(string_to_array(rule.roles,',')) OR u.additional_roles && string_to_array(rule.roles,','))");
 if(name==='pg_appointment_guard')body=body.replace("id=NEW.technician_id AND role='technician'",`id=NEW.technician_id AND ${membership('role',"'technician'")}`);
 if(['pg_repair_assignment_update','pg_repair_work_ticket_router'].includes(name))body=body.replace("id=actor AND role='technician' AND branch_id=OLD.branch_id",`id=actor AND ${membership('role',"'technician'")} AND branch_id=OLD.branch_id`);
 if(['pg_physical_return_guard','pg_service_credit_guard'].includes(name))body=body.replaceAll("u.role='accountant'",membership('u.role',"'accountant'"));
 if(['pg_repair_assignment_notification_router','repaid_managed_notice'].includes(name))body=body.replace(/\b(u|candidate)\.role='reception'/g,(_,alias:string)=>membership(alias+'.role',"'reception'"));
 if(name==='repaid_transfer_guard')body=body.replace("recipient.role NOT IN ('technician','repair_manager')",`NOT ${membership('recipient.role',"'technician','repair_manager'")}`);
 if(['pg_repair_work_command_guard','pg_repair_work_ticket_router','repaid_repair_attachment_guard','repaid_repair_item_guard','repaid_transfer_guard'].includes(name))body=postgresMultiRoleTechnicianRestrictionSql(body);
 return body;
}

export async function postgresMultiRoleSchema(db:PostgresDatabase,schema:string){
 return Boolean((await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name='users' AND column_name='additional_roles'",[schema])).rowCount);
}

export function postgresMultiRoleStatements(schema:string){
 const users=postgresRelation(schema,'users'),valid=postgresRelation(schema,'pg_valid_account_roles');
 return [
  `CREATE FUNCTION ${valid}(primary_role text, additional_roles text[]) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $roles$
    SELECT additional_roles=ARRAY(SELECT role FROM unnest(${staff}) role WHERE role=ANY(additional_roles) ORDER BY array_position(${priority},role))
      AND NOT primary_role=ANY(additional_roles)
      AND NOT EXISTS(SELECT 1 FROM unnest(additional_roles) role WHERE array_position(${priority},role)<array_position(${priority},primary_role))
  $roles$`,
  `ALTER TABLE ${users} ADD COLUMN additional_roles text[] NOT NULL DEFAULT ARRAY[]::text[],
   ADD COLUMN role_revision bigint NOT NULL DEFAULT 0 CHECK(role_revision>=0),
   ADD CONSTRAINT valid_account_roles CHECK(${valid}(role,additional_roles) AND
    (branch_id IS NOT NULL OR NOT (additional_roles && ARRAY['technician','repair_manager']::text[])))`,
 ];
}

export function postgresMultiRoleMigrationIdentity(){
 return JSON.stringify({guards,rule:'additive-role-membership-and-scoped-technician-work-v1',statements:postgresMultiRoleStatements('repaid')});
}

export async function applyPostgresMultiRoles(db:PostgresDatabase,schema:string){
 for(const sql of postgresMultiRoleStatements(schema))await db.query(sql);
 const rows=(await db.query<{name:string;source:string;ddl:string}>(`SELECT p.proname name,p.prosrc source,pg_get_functiondef(p.oid) ddl
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.pronargs=0 AND p.proname=ANY($2::text[])`,[schema,guards])).rows;
 if(rows.length!==guards.length)throw Error('Multi-role migration requires the complete previous authorization catalog');
 // The migration runner verifies the previous schema fingerprint before the
 // transaction. Replacing just prosrc preserves metadata, signatures and ACLs.
 for(const {name,source,ddl} of rows){
  const next=postgresMultiRoleGuardBody(name,source),delimited='$function$'+source+'$function$';
  if(next===source||!ddl.includes(delimited))throw Error('Unexpected authorization source for '+name);
  await db.query(ddl.replace(delimited,()=>'$function$'+next+'$function$'));
 }
}
