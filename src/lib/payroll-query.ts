import {HttpError} from './http-error';

export type PayrollQuery={employee:number|null;from:string;to:string;status:string;page:number};
export function payrollQuery(input:Record<string,string|undefined>):PayrollQuery{
 const day=(value:string|undefined)=>{
  if(!value)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw new HttpError(400,'تاریخ گزارش معتبر نیست.');
  return value;
 };
 const from=day(input.from),to=day(input.to),employee=input.employee?Number(input.employee):null,page=input.runPage?Number(input.runPage):1,status=input.status??'';
 if(from&&to&&from>to)throw new HttpError(400,'ابتدای بازه نباید پس از پایان آن باشد.');
 if(employee!==null&&(!Number.isSafeInteger(employee)||employee<1)||!Number.isSafeInteger(page)||page<1||page>100000)throw new HttpError(400,'کارمند یا صفحهٔ گزارش معتبر نیست.');
 if(!['','pending','approved','partially_paid','paid','cancelled'].includes(status))throw new HttpError(400,'وضعیت گزارش معتبر نیست.');
 return {employee,from,to,status,page};
}
