import type {DatabaseSync} from 'node:sqlite';
import {assertOutboundUrl} from './outbound';
import {decryptCredential} from './secrets';
import {smsMobile,type SmsParameters} from './sms-shared';
type Row=Record<string,unknown>;
export type SmsResult={ok:boolean;uncertain?:boolean;error?:string;messageId?:string;packId?:string};
export function smsSetting(db:DatabaseSync,key:string){return String(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value??'');}
function credential(db:DatabaseSync){const stored=smsSetting(db,'sms_api_key');return stored.startsWith('v2.')?decryptCredential(stored):stored;}
export class SmsGatewayError extends Error{constructor(message:string,public uncertain=false){super(message);}}
export async function smsIrRequest(db:DatabaseSync,path:string,body?:unknown):Promise<Row>{
 let key:string;try{key=credential(db);}catch{throw new SmsGatewayError('کلید درگاه قابل بازیابی نیست؛ تنظیم رمزگذاری را بررسی کنید.');}if(!key)throw new SmsGatewayError('کلید API پیامک ثبت نشده است.');
 const target=assertOutboundUrl('https://api.sms.ir/v1/'+path);
 let response:Response,result:Row;
 try{response=await fetch(target,{method:body===undefined?'GET':'POST',redirect:'error',headers:{'X-API-KEY':key,Accept:'application/json','Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new SmsGatewayError('درگاه sms.ir پاسخ '+response.status+' داد.',response.status>=500);
  result=await response.json();
 }catch(error){if(error instanceof SmsGatewayError)throw error;throw new SmsGatewayError('پاسخ معتبر از درگاه دریافت نشد؛ پیش از ارسال دوباره، گزارش درگاه را بررسی کنید.',true);}
 if(!result||typeof result!=='object'||!Number.isInteger(result.status))throw new SmsGatewayError('ساختار پاسخ درگاه نامعتبر است.',true);
 if(result.status!==1)throw new SmsGatewayError('درگاه درخواست را نپذیرفت؛ کد '+result.status+'.');
 return result;
}
export async function sendSms(db:DatabaseSync,msg:Row):Promise<SmsResult>{
 const provider=String(msg.provider||smsSetting(db,'sms_provider')),mobile=smsMobile(msg.recipient??db.prepare('SELECT mobile FROM customers WHERE id=?').get(Number(msg.customer_id))?.mobile);
 if(!mobile)return {ok:false,error:'شماره موبایل معتبر مشتری ثبت نشده است.'};
 if(!String(msg.body??'').trim())return {ok:false,error:'متن پیام خالی است.'};
 if(!provider||provider==='none')return {ok:false,error:'درگاه پیامک تنظیم نشده است.'};
 let networkStarted=false;
 try{
  const sender=smsSetting(db,'sms_sender'),payload=msg.payload_json?JSON.parse(String(msg.payload_json)) as {mode:string;templateId:number;parameters:SmsParameters}:null;
  if(provider==='smsir'){
   if(payload?.mode!=='verify'&&(!/^\d+$/.test(sender)||!Number.isSafeInteger(Number(sender))||Number(sender)<=0))return {ok:false,error:'شماره خط sms.ir معتبر نیست.'};
   networkStarted=true;const result=await smsIrRequest(db,payload?.mode==='verify'?'send/verify':'send/bulk',payload?.mode==='verify'?{mobile,templateId:payload.templateId,parameters:payload.parameters}:{lineNumber:Number(sender),messageText:String(msg.body),mobiles:[mobile]}),data=result.data as Row|undefined;
   const id=payload?.mode==='verify'?data?.messageId:Array.isArray(data?.messageIds)?data.messageIds[0]:null;
   if(!id||!/^\d+$/.test(String(id)))return {ok:false,uncertain:true,error:'پذیرش گزارش شد ولی شناسهٔ پیام معتبر نیست؛ گزارش درگاه را بررسی کنید.'};
   return {ok:true,messageId:String(id),packId:data?.packId==null?undefined:String(data.packId)};
  }
  if(payload?.mode==='verify')return {ok:false,error:'این قالب به درگاه sms.ir نیاز دارد.'};
  const apiKey=credential(db);if(!apiKey)return {ok:false,error:'کلید API ثبت نشده است.'};
  let url='',body:Record<string,string|boolean>|undefined;
  if(provider==='kavenegar')url=`https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/sms/send.json?receptor=${encodeURIComponent(mobile)}&sender=${encodeURIComponent(sender)}&message=${encodeURIComponent(String(msg.body))}`;
  else if(provider==='melipayamak'){url='https://rest.payamak-panel.com/api/SendSMS/SendSMS';body={username:apiKey.split('|')[0]??'',password:apiKey.split('|')[1]??'',to:mobile,from:sender,text:String(msg.body)};}
  else if(provider==='ghasedak'){url='https://gateway.ghasedak.me/rest/api/v1/WebService/SendSingleSMS';body={receptor:mobile,lineNumber:sender,message:String(msg.body),clientReferenceId:String(msg.id),udh:true};}
  else if(provider==='custom'){url=smsSetting(db,'sms_webhook_url');body={to:mobile,from:sender,text:String(msg.body)};}
  else return {ok:false,error:'درگاه ناشناخته است.'};
  const target=assertOutboundUrl(url);networkStarted=true;const response=await fetch(target,{redirect:'error',method:body?'POST':'GET',headers:{'Content-Type':provider==='melipayamak'?'application/x-www-form-urlencoded':'application/json',...(provider==='ghasedak'?{ApiKey:apiKey}:provider==='custom'?{Authorization:`Bearer ${apiKey}`}:{})},body:body?provider==='melipayamak'?new URLSearchParams(body as Record<string,string>).toString():JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});
  if(!response.ok)return {ok:false,uncertain:response.status>=500,error:'درگاه پاسخ '+response.status+' داد.'};
  const result=await response.json(),accepted=provider==='kavenegar'?result?.return?.status===200&&Array.isArray(result.entries)&&result.entries.length>0:provider==='melipayamak'?Number(result?.RetStatus)===1&&Number(result?.Value)>0:provider==='ghasedak'?result?.IsSuccess===true&&result?.StatusCode===200&&Boolean(result?.Data?.MessageId):result?.ok===true;
  return accepted?{ok:true}:{ok:false,error:'درگاه پذیرش پیام را تأیید نکرد.'};
 }catch(error){return {ok:false,uncertain:error instanceof SmsGatewayError?error.uncertain:networkStarted,error:error instanceof SmsGatewayError?error.message:networkStarted?'ارسال قطعی نیست؛ گزارش درگاه را پیش از تلاش دوباره بررسی کنید.':'تنظیمات درگاه یا محتوای پیام معتبر نیست.'};}
}
