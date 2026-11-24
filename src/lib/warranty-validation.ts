import {HttpError} from './http-error';
type Input=Record<string,unknown>;
export function warrantyText(value:unknown,label:string,max=4000,required=false){
 if(value!=null&&typeof value!=='string')throw new HttpError(400,label+' باید متن باشد.');
 const result=String(value??'').trim();if(result.length>max||(required&&result.length<3))throw new HttpError(400,label+' معتبر نیست.');return result||null;
}
export function warrantyDate(value:unknown){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value).toISOString().slice(0,10)!==value)throw new HttpError(400,'تاریخ معتبر انتخاب کنید.');return value;
}
export function warrantyPeriod(input:Input,previous?:Input){
 const start=warrantyDate(input.start_date??previous?.start_date??new Date().toISOString().slice(0,10));
 let end:string;
 if(input.end_date!=null)end=warrantyDate(input.end_date);
 else if(input.days!=null||!previous){const days=Number(input.days??90);if(!Number.isSafeInteger(days)||days<1||days>3650)throw new HttpError(400,'مدت گارانتی باید ۱ تا ۳۶۵۰ روز باشد.');end=new Date(Date.parse(start)+days*86400000).toISOString().slice(0,10);}
 else end=warrantyDate(previous.end_date);
 const days=Math.round((Date.parse(end)-Date.parse(start))/86400000);if(days<1||days>3650)throw new HttpError(400,'پایان گارانتی باید بعد از شروع و حداکثر ۳۶۵۰ روز باشد.');return {start,end,days};
}
