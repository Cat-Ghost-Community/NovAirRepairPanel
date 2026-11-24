import {recordPostgresDeploymentState} from './pg-deployment-state';
﻿import {hashLoginPassword} from '../credential-verification';
import {DEFAULT_STATUSES} from '../repair-status-definitions';
import {POSTGRES_BASELINE,productionNamespace} from './pg-production-schema';
import {applyPostgresMigrations,verifyPostgresMigrations} from './pg-migrations';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export type PostgresOwnerInput={email:string;password:string;name:string};
export function postgresOwnerInput(input:{email:unknown;password:unknown;name?:unknown}):PostgresOwnerInput{
 const email=typeof input.email==='string'?input.email.trim().toLowerCase():'',password=input.password,name=typeof input.name==='string'?input.name.trim():'مدیر سامانه';
 if(!email||email.length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.includes('\0')||typeof password!=='string'||password.length<12||password.length>1024||password.includes('\0')||!name||name.length>120||name.includes('\0'))throw Error('Explicit valid owner email, password (12–1024 characters) and name required');
 return {email,password,name};
}
/** Fresh installation only. Seed configuration before runtime guards exist,
 * within the SAME transaction as every migration. Existing schemas are never
 * adopted, emptied or upgraded here. Normal upgrades use the migration tool. */
export async function bootstrapPostgresOwner(db:PostgresDatabase,schema:string,input:PostgresOwnerInput){
 productionNamespace(schema);if(db.isTransaction())throw Error('Bootstrap requires its own administrative transaction');
 const owner=postgresOwnerInput(input),passwordHash=await hashLoginPassword(owner.password),q=(name:string)=>postgresRelation(schema,name);
 return db.transaction(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,19204320))',[schema]);
  const existing=(await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rows;
  if(existing.length)throw Error('Setup refused: existing schema requires inspection; existing accounts and data are never overwritten');
  await applyPostgresMigrations(db,schema,{targetVersion:1});
  // The immutable baseline must be empty; an installer must never convert
  // hidden business rows into a seemingly fresh database.
  const populated=(await db.query(POSTGRES_BASELINE.tables.map(table=>`SELECT '${table.name}' name WHERE EXISTS(SELECT 1 FROM ${q(table.name)} LIMIT 1)`).join(' UNION ALL '))).rows;
  if(populated.length)throw Error('Fresh PostgreSQL baseline contains existing records');
  const branch=safePostgresInteger((await db.query(`INSERT INTO ${q('branches')}(name,code) VALUES('شعبه مرکزی','MAIN') RETURNING id`)).rows[0].id),user=safePostgresInteger((await db.query(`INSERT INTO ${q('users')}(name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'owner',$4) RETURNING id`,[owner.name,owner.email,passwordHash,branch])).rows[0].id);
  await db.query(`INSERT INTO ${q('inventory_locations')}(name,is_default,branch_id) VALUES('انبار مرکزی',1,$1)`,[branch]);
  for(const [index,status]of DEFAULT_STATUSES.entries())await db.query(`INSERT INTO ${q('repair_statuses')}(name,category,color,description,allowed_next,is_open,sort,sla_hours,notify_customer,customer_visible,technician_visible,is_system) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,1,1)`,[status.name,status.category,status.color,status.desc,JSON.stringify(status.next),['waiting','open','active'].includes(status.category)?1:0,index+1,status.sla,status.notify?1:0]);
  await db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,branch_id,"after") VALUES($1,'bootstrap','user',$1,$2,$3)`,[user,branch,JSON.stringify({owner_initialized:true,default_statuses:DEFAULT_STATUSES.length,demo_business_records:false})]);
  await applyPostgresMigrations(db,schema);await verifyPostgresMigrations(db,schema);await recordPostgresDeploymentState(db,schema,{mode:'active',reason:'Verified empty native owner installation; no demonstration business records'});
  return {initialized:true,engine:'postgres' as const,owner_id:user,branch_id:branch,default_statuses:DEFAULT_STATUSES.length,demo_business_records:false};
 });
}
