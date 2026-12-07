export const SMS_VARIABLES=['customer_name','ticket','device','status','amount','link','shop','branch','estimate_number'] as const;
export type SmsParameters=Array<{name:string;value:string}>;
export const SMS_DEFAULT_BODY='{{customer_name}} عزیز، وضعیت {{device}} (پذیرش {{ticket}}): {{status}}. پیگیری: {{link}} — {{shop}}';
export function smsMobile(value:unknown){
 const digits=String(value??'').replace(/[۰-۹٠-٩]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.includes(d)?'۰۱۲۳۴۵۶۷۸۹'.indexOf(d):'٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s()-]/g,'');
 const mobile=digits.replace(/^(?:\+98|0098|98)/,'0');return /^09\d{9}$/.test(mobile)?mobile:null;
}
export function renderSms(text:string,vars:Record<string,string>){return text.replace(/\{\{(\w+)\}\}/g,(_,key)=>vars[key]??'');}
export function smsTemplateError(body:unknown,mode:unknown,templateId:unknown,parameters:unknown){
 if(typeof body!=='string'||!body.trim()||body.length>2000)return 'متن نمایشی پیام بین ۱ تا ۲۰۰۰ نویسه باشد.';
 const texts=[body];if(mode!=='text'&&mode!=='verify')return 'روش ارسال قالب معتبر نیست.';
 if(mode==='verify'){
  if(!Number.isSafeInteger(Number(templateId))||Number(templateId)<=0)return 'شناسهٔ قالب تأییدشدهٔ sms.ir را وارد کنید.';
  if(!Array.isArray(parameters)||parameters.length<1||parameters.length>10)return 'بین ۱ تا ۱۰ پارامتر قالب تعریف کنید.';
  const names=new Set<string>();for(const p of parameters){if(!p||typeof p.name!=='string'||!/^[A-Za-z][A-Za-z0-9_]{0,49}$/.test(p.name)||names.has(p.name.toLowerCase())||typeof p.value!=='string'||!p.value.trim()||p.value.length>500)return 'نام و مقدار پارامترها معتبر و بدون تکرار باشد.';names.add(p.name.toLowerCase());texts.push(p.value);}
 }
 for(const text of texts){const stripped=text.replace(/\{\{(\w+)\}\}/g,(_,key)=>SMS_VARIABLES.includes(key)?'':'{{invalid}}');if(stripped.includes('{{')||stripped.includes('}}'))return 'متغیر ناشناخته یا نگارش نامعتبر در قالب وجود دارد.';}
 return null;
}
export const SMS_IR_FINAL_DELIVERY_STATES = [1,2,4,6,7] as const;
export function smsIrDeliveryLabel(state:number|null|undefined){
 if(state==null)return '';
 const labels:Record<number,string>={1:'تحویل به گوشی',2:'عدم تحویل به گوشی',3:'در حال پردازش اپراتور',4:'عدم تحویل به اپراتور',5:'پذیرش توسط اپراتور',6:'خطای تحویل',7:'مسدود توسط فهرست سیاه'};
 return labels[state]??'وضعیت ثبت‌شده در درگاه';
}
export type SmsAccountStatus={
 credit:number;
 lines:string[];
 sender:string;
 senderReady:boolean;
 automatic:boolean;
 checkedAt:string;
};
