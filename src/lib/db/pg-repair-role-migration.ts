import {postgresRelation} from './postgres-auth';
import {postgresRepairWorkflowStatements} from './pg-repair-workflow-guards';
import {postgresRepairWorkStatements} from './pg-repair-work-guards';

/** Forward-only correction; M8's exact definition/checksum stays frozen. */
export function postgresRepairManagerAssignmentBody(schema:string){
 const statement=postgresRepairWorkflowStatements(schema).find(sql=>sql.startsWith('CREATE FUNCTION ')&&sql.includes('."pg_repair_assignment_update"()'));
 const body=statement&&/AS \$workflow\$([\s\S]*)\$workflow\$/.exec(statement)?.[1];
 if(!body)throw Error('Frozen assignment function missing');
 return repairManagerRoles(body);
}
function repairManagerRoles(body:string){
 for(const [before,after]of [
  ["supervisor.role='manager'","supervisor.role IN ('manager','repair_manager')"],
  ["id=NEW.technician_id AND role='technician'","id=NEW.technician_id AND role IN ('technician','repair_manager')"],
  ["id=NEW.technician2_id AND role='technician'","id=NEW.technician2_id AND role IN ('technician','repair_manager')"],
 ]){
  if(body.split(before).length!==2)throw Error('Frozen assignment role predicate differs');
  body=body.replace(before,after);
 }
 return repairManagerCapabilities(body);
}
function repairManagerCapabilities(body:string){
 for(const predicate of [
  "permission_actor.role IN ('owner','admin','manager')",
  "permission_actor.role IN ('owner','admin','manager','reception','technician','accountant')",
  "u.role IN ('owner','admin','manager','reception','technician')",
  "u.role IN ('owner','admin','manager','technician')",
 ])body=body.replaceAll(predicate,predicate.slice(0,-1)+",'repair_manager')");
 return body;
}
/** M9 embeds the M8 assignment body in the active work router. Updating only
 * the original M8 function leaves that active copy with the obsolete role gate. */
export function postgresRepairManagerWorkBodies(schema:string){
 const statements=postgresRepairWorkStatements(schema),bodies:Record<string,string>={};
 for(const name of ['pg_repair_work_ticket_router','pg_repair_work_command_guard','pg_repair_work_time_router']){
  const statement=statements.find(sql=>sql.startsWith('CREATE FUNCTION ')&&sql.includes('."'+name+'"()'));
  const body=statement&&/AS \$work\$([\s\S]*)\$work\$/.exec(statement)?.[1];
  if(!body)throw Error('Frozen work role function missing: '+name);
  const current=name==='pg_repair_work_ticket_router'?repairManagerRoles(body):repairManagerCapabilities(body);
  if(current===body)throw Error('Frozen work capability predicate differs: '+name);bodies[name]=current;
 }
 return bodies;
}
export function postgresRepairRoleStatements(schema:string){
 return [
  `CREATE OR REPLACE FUNCTION ${postgresRelation(schema,'pg_repair_assignment_update')}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $roles$${postgresRepairManagerAssignmentBody(schema)}$roles$`,
  ...Object.entries(postgresRepairManagerWorkBodies(schema)).map(([name,body])=>`CREATE OR REPLACE FUNCTION ${postgresRelation(schema,name)}() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $roles$${body}$roles$`),
 ];
}
