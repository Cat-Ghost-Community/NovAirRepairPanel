import type {DatabaseSync} from 'node:sqlite';
import {atomic} from './db/transaction';
import {sendSms,smsIrRequest,smsSetting,type SmsResult} from './sms-provider';
import {auditRecord} from './api';
import {smsMobile} from './sms-shared';
export async function dispatchSms(db:DatabaseSync,id:number):Promise<SmsResult>{
 const message=atomic(db,()=>{const source=db.prepare("SELECT * FROM messages WHERE id=? AND channel='sms' AND direction='out' AND status IN ('queued','failed')").get(id);if(!source)return null;
  const provider=smsSetting(db,'sms_provider');
  const recipient=smsMobile(source.recipient)?source.recipient:db.prepare('SELECT mobile FROM customers WHERE id=?').get(Number(source.customer_id))?.mobile??'';
  return db.prepare("UPDATE messages SET status='sending',provider=?,recipient=?,processing_at=?,attempts=attempts+1,last_error=NULL WHERE id=? AND status IN ('queued','failed') RETURNING *").get(provider,String(recipient),Date.now(),id);
 });
 if(!message)return {ok:false,error:'پیام قابل ارسال نیست یا درگاه تنظیم نشده است.'};
 const result=await sendSms(db,message);
 atomic(db,()=>{db.prepare("UPDATE messages SET status=?,last_error=?,provider_message_id=?,provider_pack_id=?,processing_at=NULL WHERE id=? AND attempts=? AND status IN ('sending','unknown')").run(result.ok?'sent':result.uncertain?'unknown':'failed',result.error??null,result.messageId??null,result.packId??null,id,Number(message.attempts));
  auditRecord(db,null,'dispatch','message',id,undefined,{status:result.ok?'sent':result.uncertain?'unknown':'failed',provider:message.provider,branch_id:message.branch_id});
 });return result;
}
export async function refreshSmsReport(db:DatabaseSync,id:number){
 if(smsSetting(db,'sms_provider')!=='smsir')throw Error('برای دریافت گزارش sms.ir، همان درگاه را در تنظیمات انتخاب کنید.');
 const msg=db.prepare("SELECT * FROM messages WHERE id=? AND provider='smsir' AND provider_message_id IS NOT NULL AND status IN ('sent','delivered','unknown')").get(id);if(!msg)return false;
 const result=await smsIrRequest(db,'send/'+encodeURIComponent(String(msg.provider_message_id))),data=result.data as Record<string,unknown>|undefined;
 if(!data||String(data.messageId)!==String(msg.provider_message_id)||!Number.isInteger(data.deliveryState))throw Error('گزارش تحویل معتبر دریافت نشد.');
 // Retain the provider's raw delivery state; API acceptance alone never means customer delivery.
 db.prepare('UPDATE messages SET delivery_state=?,delivery_checked_at=? WHERE id=? AND provider_message_id=?').run(Number(data.deliveryState),Date.now(),id,String(msg.provider_message_id));return true;
}
export async function runSmsWorker(db:DatabaseSync){
 if(smsSetting(db,'sms_auto_send')!=='1'||!smsSetting(db,'sms_provider')||smsSetting(db,'sms_provider')==='none')return;
 db.prepare("UPDATE messages SET status='unknown',last_error='فرایند ارسال قطع شد؛ وضعیت را نزد درگاه بررسی کنید.',processing_at=NULL WHERE channel='sms' AND status='sending' AND (processing_at<? OR processing_at IS NULL AND created_at<datetime('now','-2 minutes'))").run(Date.now()-120000);
 const rows=db.prepare("SELECT id FROM messages WHERE channel='sms' AND direction='out' AND status='queued' ORDER BY id LIMIT 10").all();for(const row of rows)await dispatchSms(db,Number(row.id));
 const reports=db.prepare("SELECT id FROM messages WHERE provider='smsir' AND status='sent' AND provider_message_id IS NOT NULL AND COALESCE(delivery_checked_at,0)<? AND attempts>0 ORDER BY COALESCE(delivery_checked_at,0),id LIMIT 5").all(Date.now()-300000);
 for(const row of reports)try{await refreshSmsReport(db,Number(row.id));}catch{db.prepare('UPDATE messages SET delivery_checked_at=? WHERE id=?').run(Date.now(),Number(row.id));console.error(JSON.stringify({event:'sms_report_unavailable',message_id:Number(row.id)}));}
}
