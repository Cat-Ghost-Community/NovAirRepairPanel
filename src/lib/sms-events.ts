import type {DatabaseSync} from 'node:sqlite';
import {smsSetting} from './sms-provider';
import {renderSms,SMS_DEFAULT_BODY,type SmsParameters} from './sms-shared';
import {customerDisplayName} from './customer-identity';
import {statusFa} from './status-fa';
import {fmtMoney} from './format';
export function enqueueStatusSms(db:DatabaseSync,ticketId:number,status:{name:string;notify_customer?:number},userId:number|null,eventKey=status.name,identity?:string){
 const rule=db.prepare('SELECT * FROM sms_event_rules WHERE event=?').get(eventKey);
 if(rule?rule.enabled!==1:!status.notify_customer)return;
 const context=smsTicketContext(db,ticketId,status.name);if(!context)return;const {ticket,vars}=context;
 const template=rule?(rule.template_id?db.prepare('SELECT * FROM message_templates WHERE id=?').get(Number(rule.template_id)):null):db.prepare("SELECT * FROM message_templates WHERE event=? AND channel='sms'").get(eventKey);
 if(template&&template.is_active!==1)return;
 const body=renderSms(String(template?.body||SMS_DEFAULT_BODY),vars),mode=String(template?.mode??'text');
 const parameters=JSON.parse(String(template?.parameters_json??'[]')) as SmsParameters;
 const history=db.prepare('SELECT MAX(id) id FROM repair_status_history WHERE ticket_id=?').get(ticketId)?.id;
 const eventIdentity=identity??`ticket:${ticketId}:status:${history??0}:${eventKey}`;
 db.prepare("INSERT OR IGNORE INTO messages(ticket_id,customer_id,direction,channel,body,status,user_id,branch_id,recipient,provider,payload_json,template_id,event_key,event_identity) VALUES(?,?,'out','sms',?,'queued',?,?,?,?,?,?,?,?)").run(ticketId,Number(ticket.customer_id),body,userId,Number(ticket.branch_id),String(ticket.mobile??''),smsSetting(db,'sms_provider')||null,JSON.stringify({mode,templateId:template?.provider_template_id??null,parameters:parameters.map(p=>({name:p.name,value:renderSms(p.value,vars)}))}),template?.id??null,eventKey,eventIdentity);
}
export function smsTicketContext(db:DatabaseSync,ticketId:number,statusName?:string){
 const ticket=db.prepare('SELECT t.*,c.first_name,c.last_name,c.salutation,c.mobile,d.brand,d.model,b.name branch_name,s.name status_name,s.category status_category FROM repair_tickets t JOIN customers c ON c.id=t.customer_id JOIN devices d ON d.id=t.device_id JOIN repair_statuses s ON s.id=t.status_id LEFT JOIN branches b ON b.id=t.branch_id WHERE t.id=?').get(ticketId);if(!ticket)return null;
 const estimate=ticket.estimate_id?db.prepare('SELECT * FROM estimates WHERE id=?').get(Number(ticket.estimate_id)):null,managed=db.prepare('SELECT stage FROM managed_repair_cases WHERE ticket_id=?').get(ticketId);
 const pendingUsable=ticket.status_category!=='closed'&&(!estimate?.valid_until||String(estimate.valid_until).slice(0,10)>=new Date().toISOString().slice(0,10));
 const publicEstimate=estimate&&['sent','viewed','approved'].includes(String(estimate.status))&&(estimate.status==='approved'||pendingUsable)&&(!managed||['customer_approval','approved_queue','repair','reception'].includes(String(managed.stage)));
 const base=smsSetting(db,'public_base_url')||process.env.APP_ORIGIN||'',link=base.replace(/\/$/,'')+(publicEstimate&&['sent','viewed'].includes(String(estimate.status))?'/track/estimate/'+encodeURIComponent(String(estimate.public_token)):'/track?ticket='+encodeURIComponent(String(ticket.number)));
 return {ticket,vars:{customer_name:customerDisplayName(ticket),ticket:String(ticket.number),device:[ticket.brand,ticket.model].filter(Boolean).join(' '),status:statusFa(statusName??String(ticket.status_name)),amount:publicEstimate?fmtMoney(Number(estimate.total)):'',link,shop:smsSetting(db,'business_name'),branch:String(ticket.branch_name??''),estimate_number:publicEstimate?String(estimate.number):''}};
}
export function smsEvents(db:DatabaseSync){
 const statuses=db.prepare('SELECT name,notify_customer FROM repair_statuses ORDER BY sort,id').all();
 return [...statuses.map(row=>({event:String(row.name),label:statusFa(String(row.name)),default_enabled:Number(row.notify_customer)})),{event:'estimate_ready',label:'برآورد آمادهٔ ارسال',default_enabled:1}];
}
export function resolvedSmsRules(db:DatabaseSync){return smsEvents(db).map(event=>{const rule=db.prepare('SELECT * FROM sms_event_rules WHERE event=?').get(event.event),legacy=db.prepare("SELECT id,is_active FROM message_templates WHERE event=? AND channel='sms'").get(event.event);return {...event,enabled:rule?rule.enabled:legacy?.is_active===0?0:event.default_enabled,template_id:rule?rule.template_id:legacy?.id??null,version:Number(rule?.version??0)};});}
