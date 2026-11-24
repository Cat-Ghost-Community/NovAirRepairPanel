import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {parsePrintSettings,PRINT_SETTING_KEYS} from '../print-settings';
import {parseDeviceCatalog,DEVICE_CATALOG_KEY} from '../device-catalog';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresCookieBranch} from './pg-branch';
import {postgresRepairReadAccess} from './pg-repair-read';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export const BUSINESS_SETTING_KEYS=['business_name','currency_unit','tax_rate','vat_enabled','duty_rate','round_to','invoice_prefix','ticket_prefix','invoice_suffix','ticket_suffix','diagnostic_fee','default_credit_limit','public_base_url','postal_api_url'] as const;
const CHAT_KEYS=['chat.max_file_mb','chat.allowed_ext','chat.edit_window_min'];
const SMS_KEYS=['sms_provider','sms_sender','sms_auto_send','sms_webhook_url'];

/** Settings rendering uses one authorized snapshot; gateway credentials never leave it. */
export async function readPostgresSettingsPage(db:PostgresDatabase,schema:string,token:string|undefined,branchCookie?:string){
 return db.transaction(async()=>{
  const actor=await requirePostgresIdentity(db,schema,token,'settings.view'),q=(name:string)=>postgresRelation(schema,name),senior=['owner','admin'].includes(actor.session.user.role);
  const branch=await postgresCookieBranch(db,schema,actor.session,branchCookie);
  const keys=[...BUSINESS_SETTING_KEYS,...PRINT_SETTING_KEYS,...CHAT_KEYS,DEVICE_CATALOG_KEY,...(senior?SMS_KEYS:[])];
  const rows=(await db.query(`SELECT key,value FROM ${q('settings')} WHERE key=ANY($1::text[])`,[keys])).rows;
  const settings=Object.fromEntries(rows.map(row=>[String(row.key),String(row.value??'')]));
  const get=(key:string,fallback='')=>settings[key]??fallback;
  const values=Object.fromEntries(BUSINESS_SETTING_KEYS.map(key=>[key,get(key,key==='ticket_prefix'?'R':key==='invoice_prefix'?'INV-':'')]));
  const statusRows=(await db.query(`SELECT id,name,color,category,allowed_next,notify_customer,sla_hours FROM ${q('repair_statuses')} ORDER BY sort,id LIMIT 201`)).rows;
  if(statusRows.length>200)throw new HttpError(409,'فهرست وضعیت‌ها نیازمند صفحه‌بندی پیکربندی است.');
  const statuses=statusRows.map(row=>{
   let allowed:unknown;try{allowed=JSON.parse(String(row.allowed_next??'[]'));}catch{throw new HttpError(409,'تعریف مسیر وضعیت نیازمند بررسی است.');}
   if(!Array.isArray(allowed)||allowed.some(value=>typeof value!=='string'))throw new HttpError(409,'تعریف مسیر وضعیت نیازمند بررسی است.');
   return {id:safePostgresInteger(row.id),name:String(row.name),color:String(row.color??''),category:String(row.category??''),allowed_next:allowed as string[],notify:Number(row.notify_customer)===1,sla:row.sla_hours==null?null:safePostgresInteger(row.sla_hours)};
  });
  let statusCounts:Record<string,number>|null=null;
  // Settings access alone does not grant visibility of branch workload.
  if(hasPerm(actor.permissions,'repairs.view')){
   const visibility=await postgresRepairReadAccess(db,schema,token,branch);
   const counts=(await db.query(`SELECT s.name,count(t.id)::text count FROM ${q('repair_statuses')} s LEFT JOIN ${q('repair_tickets')} t ON t.status_id=s.id AND ($1::bigint IS NULL OR t.branch_id=$1) AND (NOT $2::boolean OR t.technician_id=$3 OR t.technician2_id=$3) GROUP BY s.id,s.name`,[branch,visibility.assigned,actor.session.user.id])).rows;
   statusCounts=Object.fromEntries(counts.map(row=>[String(row.name),safePostgresInteger(row.count)]));
  }
  const branches=(await db.query(`SELECT id,name FROM ${q('branches')} WHERE is_active=1 AND ($1::bigint IS NULL OR id=$1) ORDER BY name,id LIMIT 201`,[branch])).rows.map(row=>({id:safePostgresInteger(row.id),name:String(row.name)}));
  if(branches.length>200)throw new HttpError(409,'فهرست شعبه‌ها نیازمند صفحه‌بندی پیکربندی است.');
  const counts=(await db.query(`SELECT (SELECT count(*) FROM ${q('services')} WHERE COALESCE(is_active,1)=1)::text services,(SELECT count(*) FROM ${q('settings')} WHERE key LIKE 'flag:%' AND value='1')::text flags`)).rows[0];
  const keyConfigured=senior&&(await db.query(`SELECT EXISTS(SELECT 1 FROM ${q('settings')} WHERE key='sms_api_key' AND length(COALESCE(value,''))>0) configured`)).rows[0].configured===true;
  const canEdit=senior&&hasPerm(actor.permissions,'settings.edit');
  return {session:actor.session,values,printValues:parsePrintSettings(settings),statuses,statusCounts,deviceTypes:parseDeviceCatalog(settings[DEVICE_CATALOG_KEY]).types.filter(type=>type.active),branches,branchCount:branches.length,serviceCount:safePostgresInteger(counts.services),flagCount:safePostgresInteger(counts.flags),canEdit,canAccessFlags:canEdit&&hasPerm(actor.permissions,'team.manage'),sms:{keyConfigured,values:Object.fromEntries(SMS_KEYS.map(key=>[key,get(key)]))},chat:{max_file_mb:get('chat.max_file_mb','10'),allowed_ext:get('chat.allowed_ext'),edit_window_min:get('chat.edit_window_min','15')}};
 },{isolation:'repeatable read',readOnly:true});
}
