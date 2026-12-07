import {hasPerm} from '../perms-shared';
import {createHash,randomBytes} from 'node:crypto';
import {HttpError} from '../http-error';
import {customerDisplayName} from '../customer-identity';
import {fmtMoney,toEnDigits} from '../format';
import {statusFa} from '../status-fa';
import {renderSms,smsMobile,smsTemplateError,SMS_DEFAULT_BODY,SMS_IR_FINAL_DELIVERY_STATES,type SmsParameters,type SmsAccountStatus} from '../sms-shared';
import {sendSmsWithSettings,smsIrIdentifier,smsIrRequestWithSettings,type SmsResult} from '../sms-provider';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgId,pgRecord,pgText} from './pg-customer-finance';
import {postgresRelation,type Scope} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {postgresRepairAccess} from './pg-repair-workflow';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

type Row=Record<string,unknown>;
const integerKeys=new Set(['id','customer_id','ticket_id','user_id','branch_id','template_id','work_command_id','version','provider_template_id','is_active','enabled','attempts','processing_at','delivery_state','delivery_checked_at']);
function present(row:Row){return Object.fromEntries(Object.entries(row).filter(([key])=>key!=='dispatch_claim').map(([key,value])=>[key,value!=null&&integerKeys.has(key)?safePostgresInteger(value as string):value]));}
// sms.ir v2 delivery codes 3 and 5 describe in-progress carrier handling.
const smsIrFinalStates=SMS_IR_FINAL_DELIVERY_STATES.join(',');
const automaticCutoff=()=>new Date(Date.now()-15*60000).toISOString();
function senior(scope:Scope){if(!['owner','admin'].includes(scope.session.user.role))throw new HttpError(403,'تنظیم پیامک شرکت فقط توسط مدیر ارشد مجاز است.');}
function checkedTemplate(input:Row,current?:Row){
 const mode=input.mode??current?.mode??'text',parameters=input.parameters??(current?JSON.parse(String(current.parameters_json)):[]),providerId=input.provider_template_id??current?.provider_template_id??null,body=input.body??current?.body,name=input.name??current?.name,isActive=input.is_active??current?.is_active??1;
 const error=smsTemplateError(body,mode,providerId,parameters);if(error)throw new HttpError(400,error);
 if(typeof name!=='string'||!name.trim()||name.length>120||name.includes('\0')||typeof body!=='string'||body.includes('\0')||![0,1].includes(Number(isActive))||input.channel!=null&&input.channel!=='sms')throw new HttpError(400,'نام، متن یا وضعیت قالب معتبر نیست.');
 return {name:name.trim(),body:body.trim(),mode:String(mode),provider_template_id:mode==='verify'?pgId(providerId):null,parameters_json:JSON.stringify(mode==='verify'?parameters:[]),is_active:Number(isActive)};
}
export class PostgresSms{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(table:string)=>postgresRelation(this.schema,table);
 private async read<T>(work:()=>Promise<T>){return this.db.isTransaction()?work():this.db.transaction(work,{isolation:'repeatable read',readOnly:true});}
 private async settings(){return Object.fromEntries((await this.db.query(`SELECT key,value FROM ${this.q('settings')} WHERE key LIKE 'sms_%' OR key IN ('business_name','public_base_url','currency_unit')`)).rows.map(row=>[String(row.key),String(row.value??'')]));}
 private async audit(actor:number|null,branch:number|null,action:string,id:number|null,after:unknown,before?:unknown){await this.db.query(`INSERT INTO ${this.q('audit_logs')}(user_id,branch_id,action,entity,entity_id,"before","after") VALUES($1,$2,$3,'message',$4,$5,$6)`,[actor,branch,action,id,before==null?null:JSON.stringify(before),JSON.stringify(after)]);}
 private async context(action:string,actor?:number,claim?:string){await this.db.query(`SELECT set_config('repaid.sms_action',$1,true),set_config('repaid.sms_actor',$2,true),set_config('repaid.sms_claim',$3,true)`,[action,actor==null?'':String(actor),claim??'']);}
 private async messageBranch(token:string|undefined,branch:number|null,id:number){
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.send',branch),row=(await this.db.query(`SELECT COALESCE(m.branch_id,t.branch_id,c.branch_id,(SELECT min(a.branch_id) FROM ${this.q('customer_branch_access')} a WHERE a.customer_id=m.customer_id HAVING count(*)=1)) branch_id FROM ${this.q('messages')} m LEFT JOIN ${this.q('repair_tickets')} t ON t.id=m.ticket_id LEFT JOIN ${this.q('customers')} c ON c.id=m.customer_id WHERE m.id=$1 AND m.channel='sms' AND m.direction='out'`,[id])).rows[0];
  if(!row||actor.branchId!=null&&String(row.branch_id)!==String(actor.branchId))throw new HttpError(404,'پیام شعبه یافت نشد.');if(row.branch_id==null)throw new HttpError(409,'انتساب شعبهٔ پیام قدیمی نیازمند بررسی مستقل است.');return pgId(row.branch_id);
 }
 async configuration(token:string|undefined,branch:number|null=null){return this.read(async()=>{
  await requirePostgresIdentity(this.db,this.schema,token,'communication.view',branch);
  const raw=(await this.db.query(`SELECT * FROM ${this.q('message_templates')} WHERE channel='sms' ORDER BY id LIMIT 1001`)).rows;if(raw.length>1000)throw new HttpError(409,'تعداد قالب‌ها نیازمند تفکیک است.');
  const events=(await this.db.query(`SELECT name event,notify_customer default_enabled FROM ${this.q('repair_statuses')} ORDER BY sort,id LIMIT 1001`)).rows;if(events.length>1000)throw new HttpError(409,'تعداد وضعیت‌ها نیازمند بررسی است.');events.push({event:'estimate_ready',default_enabled:1});
  const stored=(await this.db.query(`SELECT * FROM ${this.q('sms_event_rules')}`)).rows,rules=events.map(event=>{const rule=stored.find(row=>row.event===event.event),legacy=raw.find(row=>row.event===event.event);return {event:String(event.event),label:event.event==='estimate_ready'?'برآورد آمادهٔ ارسال':statusFa(String(event.event)),default_enabled:Number(event.default_enabled),enabled:rule?Number(rule.enabled):Number(legacy?.is_active)===0?0:Number(event.default_enabled),template_id:rule?rule.template_id==null?null:pgId(rule.template_id):legacy?pgId(legacy.id):null,version:rule?safePostgresInteger(rule.version as string):0};});
  return {templates:raw.map(present),rules};
 });}
 async recipients(token:string|undefined,branch:number|null,query:string){return this.read(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.send',branch);
  const search=toEnDigits(pgText(query,120)??'');
  if(search.length<2)return {customers:[]};
  const pattern='%'+search.replace(/[\\%_]/g,'\\$&')+'%';
  const customers=(await this.db.query(`SELECT c.id,c.first_name,c.last_name,c.mobile FROM ${this.q('customers')} c
   WHERE c.is_archived=0 AND c.mobile IS NOT NULL AND c.mobile<>'' AND
   ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${this.q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$1))
   AND (concat_ws(' ',c.first_name,c.last_name) ILIKE $2 OR c.mobile ILIKE $2 OR c.code ILIKE $2 OR c.company ILIKE $2)
   ORDER BY c.last_name,c.id LIMIT 30`,[actor.branchId,pattern])).rows.map(row=>({id:pgId(row.id),first_name:String(row.first_name??''),last_name:String(row.last_name??''),mobile:String(row.mobile??'')}));
  return {customers};
 });}
 async configure(token:string|undefined,payload:unknown,key:string|null,id?:number){
  const b=pgRecord(payload);if(id!=null)pgId(id);
  return this.db.transaction(async()=>{
   await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[this.schema,'company-sms-automation']);const initial=await requirePostgresIdentity(this.db,this.schema,token,'communication.manage');senior(initial);
   const branch=(await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0];if(!branch)throw new HttpError(409,'شعبهٔ فعال لازم است.');
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'communication.manage',branchId:pgId(branch.id),scope:'business',operation:'sms.configure',key,payload:{...b,id:id??null},authorizeReplay:async scope=>{senior(scope);}},async scope=>{
    senior(scope);await this.context('configure',scope.session.user.id);
    if(id==null&&b.action==='rule'){
     if(typeof b.event!=='string'||b.event.includes('\0')||![0,1].includes(b.enabled as number)||!Number.isSafeInteger(b.version))throw new HttpError(400,'رویداد یا وضعیت ارسال معتبر نیست.');
     if(b.event!=='estimate_ready'&&!(await this.db.query(`SELECT 1 FROM ${this.q('repair_statuses')} WHERE name=$1`,[b.event])).rowCount)throw new HttpError(400,'رویداد یافت نشد.');
     const old=(await this.db.query(`SELECT * FROM ${this.q('sms_event_rules')} WHERE event=$1 FOR UPDATE`,[b.event])).rows[0];if(b.version!==Number(old?.version??0))throw new HttpError(409,'قانون تغییر کرده است؛ تازه‌سازی کنید.');
     const template=b.template_id==null?null:pgId(b.template_id);if(template!=null&&!(await this.db.query(`SELECT 1 FROM ${this.q('message_templates')} WHERE id=$1 AND channel='sms'`,[template])).rowCount)throw new HttpError(400,'قالب یافت نشد.');
     await this.db.query(`INSERT INTO ${this.q('sms_event_rules')}(event,template_id,enabled,version) VALUES($1,$2,$3,1) ON CONFLICT(event) DO UPDATE SET template_id=EXCLUDED.template_id,enabled=EXCLUDED.enabled,version=${this.q('sms_event_rules')}.version+1`,[b.event,template,b.enabled]);await this.audit(scope.session.user.id,scope.branchId,'sms_rule',null,{event:b.event,template_id:template,enabled:b.enabled},old);return {ok:true};
    }
    if(id==null&&b.action!=='create')throw new HttpError(400,'عملیات معتبر نیست.');
    const old=id==null?undefined:(await this.db.query(`SELECT * FROM ${this.q('message_templates')} WHERE id=$1 AND channel='sms' FOR UPDATE`,[id])).rows[0];if(id!=null&&!old)throw new HttpError(404,'قالب یافت نشد.');if(old&&b.version!==Number(old.version))throw new HttpError(409,'قالب تغییر کرده است؛ تازه‌سازی کنید.');
    const fields=checkedTemplate(b,old),values=Object.values(fields),names=Object.keys(fields),result=id==null?(await this.db.query(`INSERT INTO ${this.q('message_templates')}(${names.join(',')},channel,version) VALUES(${names.map((_,i)=>'$'+(i+1)).join(',')},'sms',0) RETURNING id`,values)).rows[0]:(await this.db.query(`UPDATE ${this.q('message_templates')} SET ${names.map((name,i)=>name+'=$'+(i+1)).join(',')},version=version+1 WHERE id=$${values.length+1} RETURNING id`,[...values,id])).rows[0];const resultId=pgId(result.id);await this.audit(scope.session.user.id,scope.branchId,id==null?'sms_template_create':'sms_template_update',resultId,fields,old);return {ok:true,id:resultId};
   });
  });
 }
 private eligibleAutomatic(alias:string,cutoff="$1"){
  const message=alias,payload=message+'.payload_json::jsonb';
  return `(${message}.event_identity IS NULL OR (${message}.created_at>=${cutoff} AND EXISTS(
   SELECT 1 FROM ${this.q('repair_tickets')} t WHERE t.id=${message}.ticket_id
   AND t.status_id::text=${payload}->>'sourceStatusId'
   AND COALESCE((SELECT max(h.id)::text FROM ${this.q('repair_status_history')} h WHERE h.ticket_id=t.id),'0')=${payload}->>'sourceHistoryId'
   AND (${payload}->>'sourceEstimateId' IS NULL OR EXISTS(
     SELECT 1 FROM ${this.q('estimates')} e LEFT JOIN ${this.q('managed_repair_cases')} mc ON mc.ticket_id=t.id
     WHERE e.id=t.estimate_id AND e.id::text=${payload}->>'sourceEstimateId' AND e.status IN ('sent','viewed')
       AND (mc.ticket_id IS NULL OR mc.stage='customer_approval')
       AND (e.valid_until IS NULL OR left(e.valid_until,10)>=to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD'))
   ))
  )))`;
 }
 private async ticketContext(ticketId:number,statusName?:string){
  const ticket=(await this.db.query(`SELECT t.*,c.first_name,c.last_name,c.salutation,c.mobile,d.brand,d.model,b.name branch_name,s.name status_name,s.category status_category,e.id source_estimate_id,e.status estimate_status,e.valid_until estimate_valid_until,e.total estimate_total,e.number estimate_number,e.public_token estimate_token,m.stage managed_stage FROM ${this.q('repair_tickets')} t JOIN ${this.q('customers')} c ON c.id=t.customer_id JOIN ${this.q('devices')} d ON d.id=t.device_id JOIN ${this.q('repair_statuses')} s ON s.id=t.status_id LEFT JOIN ${this.q('branches')} b ON b.id=t.branch_id LEFT JOIN ${this.q('estimates')} e ON e.id=t.estimate_id LEFT JOIN ${this.q('managed_repair_cases')} m ON m.ticket_id=t.id WHERE t.id=$1`,[ticketId])).rows[0];if(!ticket)throw new HttpError(404,'پذیرش یافت نشد.');
  const settings=await this.settings(),usable=ticket.status_category!=='closed'&&(!ticket.estimate_valid_until||String(ticket.estimate_valid_until).slice(0,10)>=new Date().toISOString().slice(0,10)),visible=['sent','viewed','approved'].includes(String(ticket.estimate_status))&&(ticket.estimate_status==='approved'||usable)&&(!ticket.managed_stage||['customer_approval','approved_queue','repair','reception'].includes(String(ticket.managed_stage))),base=(settings.public_base_url||process.env.APP_ORIGIN||'').replace(/\/$/,'');
  const vars={customer_name:customerDisplayName(ticket),ticket:String(ticket.number),device:[ticket.brand,ticket.model].filter(Boolean).join(' '),status:statusFa(statusName??String(ticket.status_name)),amount:visible?fmtMoney(BigInt(String(ticket.estimate_total)),settings.currency_unit==='rial'?'rial':'toman'):'',link:base+(visible&&['sent','viewed'].includes(String(ticket.estimate_status))?'/track/estimate/'+encodeURIComponent(String(ticket.estimate_token)):'/track?ticket='+encodeURIComponent(String(ticket.number))),shop:settings.business_name??'',branch:String(ticket.branch_name??''),estimate_number:visible?String(ticket.estimate_number):''};return {ticket,vars,settings};
 }
 async enqueueStatus(ticketId:number,status:{name:string;notify_customer?:number},userId:number|null,eventKey=status.name,identity?:string,workId?:number){
  if(!this.db.isTransaction())throw Error('SMS event enqueue must share its source transaction');
  const rule=(await this.db.query(`SELECT * FROM ${this.q('sms_event_rules')} WHERE event=$1`,[eventKey])).rows[0];if(rule?Number(rule.enabled)!==1:!status.notify_customer)return null;
  const template=rule?(rule.template_id==null?null:(await this.db.query(`SELECT * FROM ${this.q('message_templates')} WHERE id=$1 AND channel='sms'`,[rule.template_id])).rows[0]):(await this.db.query(`SELECT * FROM ${this.q('message_templates')} WHERE event=$1 AND channel='sms'`,[eventKey])).rows[0];if(template&&Number(template.is_active)!==1)return null;
  const {ticket,vars,settings}=await this.ticketContext(ticketId,status.name),parameters=JSON.parse(String(template?.parameters_json??'[]')) as SmsParameters,body=renderSms(String(template?.body||SMS_DEFAULT_BODY),vars);if(settings.sms_auto_send!=='1'||!settings.sms_provider||settings.sms_provider==='none'||!smsMobile(ticket.mobile))return null;if(!body.trim()||body.length>2000||body.includes('\0'))throw new HttpError(409,'متن پیامک خودکار معتبر نیست.');
  const sourceHistoryId=String((await this.db.query(`SELECT max(id) id FROM ${this.q('repair_status_history')} WHERE ticket_id=$1`,[ticketId])).rows[0].id??0);
  const eventIdentity=identity??'ticket:'+ticketId+':status:'+sourceHistoryId+':'+eventKey;
  await this.context('enqueue',userId??undefined);const row=(await this.db.query(`INSERT INTO ${this.q('messages')}(ticket_id,customer_id,direction,channel,body,status,user_id,branch_id,recipient,provider,payload_json,template_id,event_key,event_identity,work_command_id) VALUES($1,$2,'out','sms',$3,'queued',$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(event_identity) WHERE event_identity IS NOT NULL DO NOTHING RETURNING id`,[ticketId,ticket.customer_id,body,userId,ticket.branch_id,String(ticket.mobile??''),settings.sms_provider||null,JSON.stringify({mode:template?.mode??'text',templateId:template?.provider_template_id==null?null:pgId(template.provider_template_id),sourceStatusId:String(ticket.status_id),sourceHistoryId,sourceEstimateId:vars.link.includes('/track/estimate/')?String(ticket.source_estimate_id):null,parameters:parameters.map(p=>({name:p.name,value:renderSms(p.value,vars)}))}),template?.id??null,eventKey,eventIdentity,workId??null])).rows[0];return row?pgId(row.id):null;
 }
 async queue(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const b=pgRecord(payload),customerId=pgId(b.customer_id);if(b.channel!=null&&b.channel!=='sms')throw new HttpError(400,'فقط پیامک پشتیبانی می‌شود.');const initial=await requirePostgresIdentity(this.db,this.schema,token,'communication.send',branch);
  return this.db.transaction(async()=>{
   const customer=(await this.db.query(`SELECT c.* FROM ${this.q('customers')} c WHERE c.id=$1 AND ($2::bigint IS NULL OR EXISTS(SELECT 1 FROM ${this.q('customer_branch_access')} WHERE customer_id=c.id AND branch_id=$2)) FOR SHARE`,[customerId,initial.branchId])).rows[0];if(!customer)throw new HttpError(404,'مشتری یافت نشد.');
   let ticketId:number|null=null,target=initial.branchId,context:Awaited<ReturnType<PostgresSms['ticketContext']>>|null=null;
   if(b.ticket_number){const ticket=(await this.db.query(`SELECT id,branch_id FROM ${this.q('repair_tickets')} WHERE number=$1 AND customer_id=$2`,[String(b.ticket_number).trim(),customerId])).rows[0];if(!ticket)throw new HttpError(404,'پذیرش مشتری یافت نشد.');ticketId=pgId(ticket.id);target=pgId(ticket.branch_id);await postgresRepairAccess(this.db,this.schema,token,initial.branchId,ticketId,{permission:'communication.send'});context=await this.ticketContext(ticketId);}
   if(target==null){const only=(await this.db.query(`SELECT min(branch_id) branch_id FROM ${this.q('customer_branch_access')} WHERE customer_id=$1 HAVING count(*)=1`,[customerId])).rows[0];target=customer.branch_id==null?only?.branch_id==null?null:pgId(only.branch_id):pgId(customer.branch_id);}if(target==null)throw new HttpError(400,'شعبهٔ پیام را انتخاب کنید.');
   return postgresDurableOperation(this.db,this.schema,token??'',{permission:'communication.send',branchId:target,operation:'sms.manual',key,payload:b,authorizeReplay:async()=>{if(ticketId)await postgresRepairAccess(this.db,this.schema,token,target,ticketId,{permission:'communication.send'});}},async scope=>{
    const template=b.template_id?(await this.db.query(`SELECT * FROM ${this.q('message_templates')} WHERE id=$1 AND channel='sms' AND is_active=1 FOR SHARE`,[pgId(b.template_id)])).rows[0]:null;if(b.template_id&&!template)throw new HttpError(400,'قالب فعال یافت نشد.');const parameters=JSON.parse(String(template?.parameters_json??'[]')) as SmsParameters;
    if(template&&!ticketId&&[String(template.body),...parameters.map(p=>p.value)].some(value=>/\{\{(ticket|device|status|amount|link|branch|estimate_number)\}\}/.test(value)))throw new HttpError(400,'برای این قالب، شمارهٔ پذیرش لازم است.');
    const settings=context?.settings??await this.settings(),vars=context?.vars??{customer_name:customerDisplayName(customer),shop:settings.business_name??''},body=template?renderSms(String(template.body),vars):typeof b.body==='string'?b.body.trim():'';if(!body||body.length>2000||body.includes('\0'))throw new HttpError(400,'متن پیامک معتبر لازم است.');if(!smsMobile(customer.mobile))throw new HttpError(400,'شمارهٔ موبایل معتبر لازم است.');
    await this.context('enqueue',scope.session.user.id);const id=pgId((await this.db.query(`INSERT INTO ${this.q('messages')}(customer_id,ticket_id,direction,channel,body,status,user_id,branch_id,recipient,provider,template_id,payload_json) VALUES($1,$2,'out','sms',$3,'queued',$4,$5,$6,$7,$8,$9) RETURNING id`,[customerId,ticketId,body,scope.session.user.id,scope.branchId,String(customer.mobile),settings.sms_provider||null,template?.id??null,JSON.stringify({mode:template?.mode??'text',templateId:template?.provider_template_id==null?null:pgId(template.provider_template_id),parameters:parameters.map(p=>({name:p.name,value:renderSms(p.value,vars)}))})])).rows[0].id);await this.audit(scope.session.user.id,scope.branchId,'create',id,{customer_id:customerId,channel:'sms'});return {id};
   });
  });
 }
 async list(token:string|undefined,branch:number|null,status=''){return this.read(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.view',branch);if(status&&!['queued','sending','sent','failed','unknown','cancelled','delivered'].includes(status))throw new HttpError(400,'وضعیت صف معتبر نیست.');
  const pricing=(await this.db.query(`SELECT value FROM ${this.q('settings')} WHERE key='flag:hide.prices'`)).rows[0]?.value;
  const user=actor.session.user,redact=!['owner','admin'].includes(user.role)&&(!hasPerm(actor.permissions,'estimates.view')||(pricing==null?user.role==='technician':pricing==='1'));
  const statusSql="CASE WHEN m.provider='smsir' AND m.delivery_state=1 AND m.status IN ('sent','unknown') THEN 'delivered' ELSE m.status END";
  const from=`FROM ${this.q('messages')} m LEFT JOIN ${this.q('repair_tickets')} t ON t.id=m.ticket_id LEFT JOIN ${this.q('customers')} c ON c.id=m.customer_id`,scope=`m.channel='sms' AND ($1::bigint IS NULL OR COALESCE(m.branch_id,t.branch_id,c.branch_id,(SELECT min(a.branch_id) FROM ${this.q('customer_branch_access')} a WHERE a.customer_id=m.customer_id HAVING count(*)=1))=$1)`,messages=(await this.db.query(`SELECT m.id,m.customer_id,m.ticket_id,m.branch_id,m.recipient,m.channel,COALESCE(NOT ${this.eligibleAutomatic('m','$4')},true) automatic_stale,m.provider,${statusSql} status,m.created_at,m.provider_message_id,m.delivery_state,m.delivery_checked_at,CASE WHEN $3::boolean THEN 'متن پیام برای این حساب قابل نمایش نیست.' ELSE m.body END body,CASE WHEN $3::boolean THEN NULL ELSE m.last_error END last_error,COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') customer_name,c.mobile,u.name user_name ${from} LEFT JOIN ${this.q('users')} u ON u.id=m.user_id WHERE ${scope} AND ($2='' OR (${statusSql})=$2) ORDER BY m.id DESC LIMIT 200`,[actor.branchId,status,redact,automaticCutoff()])).rows.map(present),counts=(await this.db.query(`SELECT ${statusSql} status,count(*)::int c ${from} WHERE ${scope} GROUP BY 1`,[actor.branchId])).rows;return {messages,counts,provider:(await this.settings()).sms_provider??'none'};
 });}
 private async claim(id:number,nonce:string,actor:number|null){
  const source=(await this.db.query(`SELECT m.*,c.mobile FROM ${this.q('messages')} m LEFT JOIN ${this.q('customers')} c ON c.id=m.customer_id WHERE m.id=$1 AND m.channel='sms' AND m.direction='out' AND m.status IN ('queued','failed') FOR UPDATE OF m`,[id])).rows[0];if(!source)return null;const settings=await this.settings(),provider=settings.sms_provider??'none';if(!provider||provider==='none')throw new HttpError(409,'درگاه پیامک تنظیم نشده است.');
  await this.context('claim',actor??undefined);const message=(await this.db.query(`UPDATE ${this.q('messages')} SET status='sending',provider=$2,recipient=$3,attempts=attempts+1,processing_at=$4,dispatch_claim=$5,last_error=NULL,provider_message_id=NULL,provider_pack_id=NULL WHERE id=$1 RETURNING *`,[id,provider,smsMobile(source.recipient)??smsMobile(source.mobile)??'',Date.now(),nonce])).rows[0];await this.audit(actor,message.branch_id==null?null:pgId(message.branch_id),'sms_claim',id,{attempt:Number(message.attempts),provider,claim:nonce});return {message,settings};
 }
 private async transmit(claim:{message:Row;settings:Record<string,string>},nonce:string):Promise<SmsResult>{
  const result=await sendSmsWithSettings(key=>claim.settings[key]??'',claim.message),id=pgId(claim.message.id);
  await this.db.transaction(async()=>{await this.context('result',undefined,nonce);const changed=await this.db.query(`UPDATE ${this.q('messages')} SET status=$2,last_error=$3,provider_message_id=$4,provider_pack_id=$5,processing_at=NULL WHERE id=$1 AND dispatch_claim=$6 AND attempts=$7 AND status IN ('sending','unknown')`,[id,result.ok?'sent':result.uncertain?'unknown':'failed',result.error??null,result.messageId??null,result.packId??null,nonce,claim.message.attempts]);if(changed.rowCount)await this.audit(null,claim.message.branch_id==null?null:pgId(claim.message.branch_id),'dispatch',id,{status:result.ok?'sent':result.uncertain?'unknown':'failed',attempt:Number(claim.message.attempts),provider:claim.message.provider,provider_message_id:result.messageId??null});});return result;
 }
 async report(id:number){
  const settings=await this.settings();if(settings.sms_provider!=='smsir')throw new HttpError(409,'درگاه sms.ir را انتخاب کنید.');const msg=(await this.db.query(`SELECT id,branch_id,provider_message_id,delivery_state FROM ${this.q('messages')} WHERE id=$1 AND provider='smsir' AND provider_message_id IS NOT NULL AND status IN ('sent','unknown','delivered')`,[id])).rows[0];if(!msg)return false;
  if(SMS_IR_FINAL_DELIVERY_STATES.some(state=>state===Number(msg.delivery_state)))return true;
  const result=await smsIrRequestWithSettings(key=>settings[key]??'','send/'+encodeURIComponent(String(msg.provider_message_id))),data=result.data as Row|undefined;if(!data||String(data.messageId)!==String(msg.provider_message_id)||data.deliveryState!=null&&(!Number.isSafeInteger(data.deliveryState)||Number(data.deliveryState)<0||Number(data.deliveryState)>255))throw new HttpError(502,'گزارش تحویل معتبر دریافت نشد.');
  return this.db.transaction(async()=>{await this.context('report');const updated=await this.db.query(`UPDATE ${this.q('messages')} SET delivery_state=$2,delivery_checked_at=$3 WHERE id=$1 AND provider_message_id=$4 AND status IN ('sent','unknown','delivered') AND COALESCE(delivery_state,0) NOT IN (${smsIrFinalStates})`,[id,data.deliveryState??null,Date.now(),String(msg.provider_message_id)]);if(updated.rowCount)await this.audit(null,msg.branch_id==null?null:pgId(msg.branch_id),'sms_report',id,{delivery_state:data.deliveryState,provider_message_id:msg.provider_message_id});return Boolean(updated.rowCount);});
 }
 async action(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const b=pgRecord(payload);if(!['send_now','retry','cancel','report','confirm_not_sent','retry_all_failed'].includes(String(b.action)))throw new HttpError(400,'عملیات پیامک معتبر نیست.');
  if(b.action==='retry_all_failed'){
   const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.send',branch),attribution=actor.branchId??actor.session.user.branch_id??pgId((await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0]?.id);
   const batch=await postgresDurableOperation(this.db,this.schema,token??'',{permission:'communication.send',branchId:attribution,scope:'business',operation:'sms.retry_batch',key,payload:{action:b.action,branch_id:actor.branchId}},async scope=>{const ids=(await this.db.query(`SELECT m.id FROM ${this.q('messages')} m WHERE m.status='failed' AND m.channel='sms' AND m.direction='out' AND ($1::bigint IS NULL OR m.branch_id=$1) AND ${this.eligibleAutomatic('m','$2')} ORDER BY m.id LIMIT 50`,[actor.branchId,automaticCutoff()])).rows.map(row=>pgId(row.id));await this.audit(scope.session.user.id,actor.branchId,'sms_retry_batch',null,{message_ids:ids});return {ids};});
   let sent=0;for(const id of batch.ids){const childKey='smsbatch_'+createHash('sha256').update(String(key)+'\0'+id).digest('hex'),result=await this.action(token,branch,{id,action:'retry'},childKey);if('sent' in result&&result.sent)sent++;}return {done:true,retried:batch.ids.length,sent};
  }
  const id=pgId(b.id),target=await this.messageBranch(token,branch,id);
  if(b.action==='report'){await requirePostgresIdentity(this.db,this.schema,token,'communication.send',target);return {done:await this.report(id)};}
  const nonce=randomBytes(16).toString('hex');let claimed:{message:Row;settings:Record<string,string>}|null=null;
  const result=await postgresDurableOperation(this.db,this.schema,token??'',{permission:'communication.send',branchId:target,operation:'sms.dispatch',key,payload:{...b,id},authorizeReplay:async()=>{await this.messageBranch(token,branch,id);if(b.action==='confirm_not_sent'){const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.manage',target);senior(actor);}}},async scope=>{
   await this.messageBranch(token,target,id);const msg=(await this.db.query(`SELECT * FROM ${this.q('messages')} WHERE id=$1 AND channel='sms' AND direction='out' FOR UPDATE`,[id])).rows[0];if(!msg)throw new HttpError(404,'پیام شعبه یافت نشد.');
   if(b.action==='send_now'||b.action==='retry'){
    if(msg.event_identity!=null&&!(await this.db.query(`SELECT 1 FROM ${this.q('messages')} m WHERE m.id=$2 AND ${this.eligibleAutomatic('m')}`,[automaticCutoff(),id])).rowCount)throw new HttpError(409,'این پیام خودکار قدیمی است. پیام تازه‌ای آماده کنید.');
    claimed=await this.claim(id,nonce,scope.session.user.id);if(!claimed)throw new HttpError(409,'پیام قابل ارسال نیست؛ صف را تازه کنید.');return {done:true,claim:nonce};}
   if(b.action==='confirm_not_sent'){senior(await requirePostgresIdentity(this.db,this.schema,token,'communication.manage',target));if(b.confirmed!==true||typeof b.reason!=='string'||b.reason.trim().length<10||b.reason.length>2000||b.reason.includes('\0'))throw new HttpError(400,'شرح مستند بررسی درگاه و تأیید مدیر لازم است.');if(msg.status!=='unknown'||msg.provider_message_id!=null)throw new HttpError(409,'فقط پیام نامشخص بدون شناسهٔ درگاه قابل بازگردانی است.');}
   else if(msg.status!=='queued')throw new HttpError(409,'پیام دیگر در صف نیست.');
   await this.context(b.action==='cancel'?'cancel':'requeue',scope.session.user.id);await this.db.query(`UPDATE ${this.q('messages')} SET status=$2,processing_at=NULL,dispatch_claim=NULL,last_error=NULL WHERE id=$1`,[id,b.action==='cancel'?'cancelled':'queued']);await this.audit(scope.session.user.id,target,b.action==='cancel'?'cancel':'reconcile_not_sent',id,{status:b.action==='cancel'?'cancelled':'queued',reason:b.reason??null},{status:msg.status});return {done:true};
  });
  // The callback runs only for a newly committed receipt. Replaying its result
  // cannot repeat a provider call, even when the first HTTP acknowledgement was lost.
  if(claimed){const sent=await this.transmit(claimed,nonce);return {done:true,sent:sent.ok,error:sent.error};}
  if(b.action==='send_now'||b.action==='retry'){const current=(await this.db.query(`SELECT status,last_error FROM ${this.q('messages')} WHERE id=$1`,[id])).rows[0];return {done:true,sent:['sent','delivered'].includes(String(current?.status)),error:current?.last_error==null?undefined:String(current.last_error)};}return {done:result.done};
 }
 async worker(){
  const settings=await this.settings();
  await this.db.transaction(async()=>{await this.context('stale');const stale=(await this.db.query(`UPDATE ${this.q('messages')} SET status='unknown',processing_at=NULL,last_error='Interrupted send: review provider evidence before any retry' WHERE channel='sms' AND direction='out' AND status='sending' AND (processing_at<$1 OR processing_at IS NULL) RETURNING id,branch_id,attempts`,[Date.now()-120000])).rows;for(const row of stale)await this.audit(null,row.branch_id==null?null:pgId(row.branch_id),'sms_interrupted',pgId(row.id),{status:'unknown',attempt:Number(row.attempts)});});
  for(let n=0;settings.sms_auto_send==='1'&&settings.sms_provider&&settings.sms_provider!=='none'&&n<10;n++){
   const nonce=randomBytes(16).toString('hex'),claimed=await this.db.transaction(async()=>{const row=(await this.db.query(`SELECT m.id FROM ${this.q('messages')} m WHERE m.channel='sms' AND m.direction='out' AND m.status='queued' AND ${this.eligibleAutomatic('m')} ORDER BY m.id LIMIT 1 FOR UPDATE SKIP LOCKED`,[automaticCutoff()])).rows[0];return row?this.claim(pgId(row.id),nonce,null):null;});if(!claimed)break;await this.transmit(claimed,nonce);
  }
  if(settings.sms_provider!=='smsir')return;
  const reports=(await this.db.query(`SELECT id FROM ${this.q('messages')} WHERE provider='smsir' AND status='sent' AND provider_message_id IS NOT NULL AND COALESCE(delivery_state,0) NOT IN (${smsIrFinalStates}) AND COALESCE(delivery_checked_at,0)<$1 ORDER BY COALESCE(delivery_checked_at,0),id LIMIT 5`,[Date.now()-300000])).rows;for(const row of reports)try{await this.report(pgId(row.id));}catch{
   await this.db.transaction(async()=>{await this.context('report');await this.db.query(`UPDATE ${this.q('messages')} SET delivery_checked_at=$2 WHERE id=$1 AND provider='smsir' AND status='sent' AND provider_message_id IS NOT NULL`,[pgId(row.id),Date.now()]);await this.audit(null,null,'sms_report_unavailable',pgId(row.id),{retry_after_ms:300000});});console.error(JSON.stringify({event:'sms_report_unavailable',message_id:pgId(row.id)}));
  }
 }
 async account(token:string|undefined):Promise<SmsAccountStatus>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'settings.edit');
  senior(actor);
  const settings=await this.settings();
  if(settings.sms_provider!=='smsir')throw new HttpError(409,'ابتدا درگاه sms.ir را ذخیره کنید.');
  const reader=(key:string)=>settings[key]??'';
  const [creditResponse,linesResponse]=await Promise.all([smsIrRequestWithSettings(reader,'credit'),smsIrRequestWithSettings(reader,'line')]);
  const credit=creditResponse.data,lines=Array.isArray(linesResponse.data)?linesResponse.data.map(smsIrIdentifier):null;
  if(typeof credit!=='number'||!Number.isFinite(credit)||credit<0||!lines||lines.some(line=>line===null))throw new HttpError(502,'اعتبار یا فهرست خطوط sms.ir پاسخ معتبر ندارد.');
  const sender=toEnDigits(settings.sms_sender??'').trim();
  return {credit,lines:[...new Set(lines.filter((line):line is string=>line!==null))],sender,senderReady:lines.includes(sender),automatic:settings.sms_auto_send==='1',checkedAt:new Date().toISOString()};
 }
 async pageSettings(token:string|undefined,branch:number|null){return this.read(async()=>{const actor=await requirePostgresIdentity(this.db,this.schema,token,'communication.send',branch),canConfigure=['owner','admin'].includes(actor.session.user.role)&&hasPerm(actor.permissions,'settings.edit'),stored=await this.settings(),values:Record<string,string>={sms_provider:stored.sms_provider??'none',sms_sender:stored.sms_sender??'',has_sms_api_key:stored.sms_api_key?'1':'0'};if(canConfigure)values.sms_webhook_url=stored.sms_webhook_url??'';return {values,canConfigure};});}
}
