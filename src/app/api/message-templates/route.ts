import type {NextRequest} from 'next/server';
import {getDb} from '@/lib/db/schema';
import {requireSession,requirePerm,readJson,ok,fail,HttpError,auditRecord} from '@/lib/api';
import {resolvedSmsRules,smsEvents} from '@/lib/sms-events';
import {smsTemplateError} from '@/lib/sms-shared';
import {atomic} from '@/lib/db/transaction';
export async function GET(req:NextRequest){try{const session=requireSession(req);requirePerm(session,'communication.view');const db=getDb();return ok({templates:db.prepare("SELECT * FROM message_templates WHERE channel='sms' ORDER BY id").all(),rules:resolvedSmsRules(db)});}catch(error){return fail(error);}}
export async function POST(req:NextRequest){try{
 const session=requireSession(req);requirePerm(session,'communication.manage');if(!['owner','admin'].includes(session.user.role))throw new HttpError(403,'تنظیم خودکار پیامک شرکت فقط توسط مدیر ارشد مجاز است.');const body=await readJson(req),db=getDb();
 return ok(atomic(db,()=>{
  if(body.action==='rule'){
   if(!smsEvents(db).some(e=>e.event===body.event)||![0,1].includes(body.enabled))throw new HttpError(400,'رویداد یا وضعیت ارسال معتبر نیست.');
   const current=db.prepare('SELECT version FROM sms_event_rules WHERE event=?').get(body.event);if(body.version!==Number(current?.version??0))throw new HttpError(409,'قانون در پنجرهٔ دیگری تغییر کرد؛ تازه‌سازی کنید.');
   const templateId=body.template_id==null?null:Number(body.template_id);if(templateId!==null&&!db.prepare("SELECT 1 FROM message_templates WHERE id=? AND channel='sms'").get(templateId))throw new HttpError(400,'قالب انتخابی یافت نشد.');
   db.prepare('INSERT INTO sms_event_rules(event,template_id,enabled,version) VALUES(?,?,?,1) ON CONFLICT(event) DO UPDATE SET template_id=excluded.template_id,enabled=excluded.enabled,version=version+1').run(body.event,templateId,body.enabled);
   auditRecord(db,session,'update','sms_rule',null,undefined,{event:body.event,enabled:body.enabled,template_id:templateId});return {ok:true};
  }
  if(body.action!=='create')throw new HttpError(400,'عملیات معتبر نیست.');
  const error=smsTemplateError(body.body,body.mode,body.provider_template_id,body.parameters);if(error)throw new HttpError(400,error);
  if(typeof body.name!=='string'||!body.name.trim()||body.name.length>120)throw new HttpError(400,'نام قالب معتبر نیست.');
  if(body.is_active!==undefined&&![0,1].includes(body.is_active))throw new HttpError(400,'وضعیت قالب معتبر نیست.');
  const id=Number(db.prepare("INSERT INTO message_templates(name,event,channel,body,mode,provider_template_id,parameters_json,is_active) VALUES(?,NULL,'sms',?,?,?,?,?)").run(body.name.trim(),body.body.trim(),body.mode,body.mode==='verify'?Number(body.provider_template_id):null,JSON.stringify(body.mode==='verify'?body.parameters:[]),body.is_active??1).lastInsertRowid);
  auditRecord(db,session,'create','message_template',id);return {ok:true,id};
 }));
}catch(error){return fail(error);}}
