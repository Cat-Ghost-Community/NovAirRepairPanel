import {HttpError} from './http-error';
import {toEnDigits} from './format';

export const MAX_QC_CRITERIA=32;
export const QC_NOTE_LIMIT=2000;
export const QC_VALUE_LIMIT=300;
export const QC_KINDS={checkbox:'چک‌باکس',text:'ثبت متن',number:'ثبت عدد',select:'انتخاب از فهرست'} as const;
export const QC_NOTE_RULES={optional:'اختیاری',fault:'الزامی در صورت خرابی',always:'همیشه الزامی'} as const;
export type QcCriterion={
 id:string;label:string;instructions:string;kind:keyof typeof QC_KINDS;
 noteRule:keyof typeof QC_NOTE_RULES;options?:string[];
};
export type QcAnswer={checked:boolean;result:''|'pass'|'fail';value:string;note:string};
export type QcResult=QcCriterion&{checked:true;result:'pass'|'fail';value:string;note:string};
export type QcSnapshot={deviceType:string;catalogRevision:number;items:QcResult[]};

function record(value:unknown):value is Record<string,unknown>{
 return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function text(value:unknown,max:number):value is string{
 return typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}
export function validateQcCriteria(value:unknown):QcCriterion[]{
 const fail=()=>{throw new HttpError(400,'عنوان، نوع ورودی و گزینه‌های معیارهای کنترل کیفیت را بررسی کنید.');};
 if(!Array.isArray(value)||value.length>MAX_QC_CRITERIA)return fail();
 const ids=new Set<string>(),labels=new Set<string>();
 return value.map(candidate=>{
  if(!record(candidate))return fail();
  const {id,label,instructions,kind,noteRule,options}=candidate;
  if(typeof id!=='string'||!/^qc_[a-z0-9_]{1,36}$/.test(id)||ids.has(id)||
     !text(label,80)||!label.trim()||/[\r\n\t]/.test(label)||labels.has(label.trim().toLowerCase())||
     !text(instructions,300)||typeof kind!=='string'||!Object.hasOwn(QC_KINDS,kind)||
     typeof noteRule!=='string'||!Object.hasOwn(QC_NOTE_RULES,noteRule))return fail();
  ids.add(id);labels.add(label.trim().toLowerCase());
  const criterion:QcCriterion={id,label:label.trim(),instructions:instructions.trim(),kind:kind as QcCriterion['kind'],noteRule:noteRule as QcCriterion['noteRule']};
  if(kind==='select'){
   if(!Array.isArray(options)||options.length<2||options.length>20||
      !options.every(option=>text(option,80)&&option.trim()&&!/[\r\n\t]/.test(option)))return fail();
   criterion.options=options.map(option=>option.trim());
   if(new Set(criterion.options).size!==options.length)return fail();
  }
  return criterion;
 });
}

export function qcNoteRequired(criterion:QcCriterion,result:QcAnswer['result']){
 return criterion.noteRule==='always'||criterion.noteRule==='fault'&&result==='fail';
}
export function qcAnswerError(criterion:QcCriterion,answer:unknown){
 if(!record(answer)||answer.checked!==true||(answer.result!=='pass'&&answer.result!=='fail'))return 'بررسی و نتیجه را ثبت کنید.';
 if(!text(answer.note,QC_NOTE_LIMIT)||qcNoteRequired(criterion,answer.result)&&!answer.note.trim())return 'توضیح این معیار الزامی یا نامعتبر است.';
 if(!text(answer.value,QC_VALUE_LIMIT))return 'مقدار ثبت‌شده معتبر نیست.';
 const value=answer.value.trim();
 if(criterion.kind==='text'&&!value)return 'مشاهدهٔ خود را ثبت کنید.';
 if(criterion.kind==='number'&&!/^-?\d{1,12}(?:\.\d{1,6})?$/.test(toEnDigits(value).replace('٫','.')))return 'مقدار عددی معتبر وارد کنید.';
 if(criterion.kind==='select'&&!criterion.options?.includes(value))return 'یکی از گزینه‌های مجاز را انتخاب کنید.';
 if(criterion.kind==='checkbox'&&value)return 'این معیار مقدار جداگانه ندارد.';
 return null;
}

export function validateQcAnswers(criteria:QcCriterion[],answers:unknown,overall:'pass'|'fail'):QcResult[]{
 if(answers===undefined&&criteria.length===0)return [];
 if(!record(answers)||Object.keys(answers).length!==criteria.length||
    criteria.some(criterion=>!Object.hasOwn(answers,criterion.id)))throw new HttpError(400,'نتیجهٔ همهٔ معیارهای این دستگاه را ثبت کنید.');
 return criteria.map(criterion=>{
  const input=answers[criterion.id],error=qcAnswerError(criterion,input);
  if(error)throw new HttpError(400,`${criterion.label} — ${error}`);
  const {result,value,note}=input as QcAnswer&{result:'pass'|'fail'};
  if(result==='fail'&&overall==='pass')throw new HttpError(400,'با وجود معیار معیوب، پذیرش قابل تأیید نیست.');
  return {...criterion,checked:true,result,value:criterion.kind==='number'?toEnDigits(value.trim()).replace('٫','.'):value.trim(),note:note.trim()};
 });
}
