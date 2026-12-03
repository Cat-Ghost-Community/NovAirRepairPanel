import {HttpError} from '../http-error';
import {resolvePaging} from '../pagination';
import {hasPerm} from '../perms-shared';
import {signatureValidationError} from '../signature-validation';
import {autoSummary,type DailyReport,type DayActivity} from '../daily-report-shared';
import {requirePostgresIdentity} from './pg-app-auth';
import {pgDay,pgId,pgRecord,pgText} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

function number(value:unknown){return safePostgresInteger(value as string|number|bigint);}
function nullableText(value:unknown){return value==null?null:String(value);}
function reviewTickets(value:unknown){
 let tickets:unknown;
 try{tickets=JSON.parse(String(value??'[]'));}catch{return [];}
 if(!Array.isArray(tickets))return [];
 return tickets.flatMap((ticket:unknown)=>{
  if(!ticket||typeof ticket!=='object')return [];
  const {number,device,status}=ticket as Record<string,unknown>;
  return typeof number==='string'&&typeof device==='string'&&typeof status==='string'?[{number,device,status}]:[];
 });
}
export function presentDailyReport(row:Record<string,unknown>):DailyReport&{branch_id:number|null;reviewed_by:number|null;review_note:string;created_at:string}{return {id:pgId(row.id),user_id:pgId(row.user_id),report_date:String(row.report_date),summary:String(row.summary??''),achievements:String(row.achievements??''),blockers:String(row.blockers??''),tomorrow:String(row.tomorrow??''),mood:number(row.mood),worked_minutes:number(row.worked_minutes),ticket_count:number(row.ticket_count),tickets_json:String(row.tickets_json??'[]'),shift_start:String(row.shift_start??''),shift_end:String(row.shift_end??''),signature_data:nullableText(row.signature_data),status:String(row.status),submitted_at:nullableText(row.submitted_at),updated_at:String(row.updated_at),revision:number(row.revision??0),branch_id:row.branch_id==null?null:pgId(row.branch_id),reviewed_by:row.reviewed_by==null?null:pgId(row.reviewed_by),review_note:String(row.review_note??''),created_at:String(row.created_at)};}
export function dailyReportContent(payload:unknown){
 const body=pgRecord(payload),date=pgDay(body.report_date),status=body.status??'draft',mood=Number(body.mood??3);if(!['draft','submitted'].includes(String(status))||!Number.isSafeInteger(mood)||mood<1||mood>5)throw new HttpError(400,'وضعیت و حال‌وهوای گزارش معتبر نیست.');
 const text=(key:string)=>pgText(body[key]??'',10000)??'',time=(key:string)=>{const value=pgText(body[key]??'',5)??'';if(value&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw new HttpError(400,'ساعت شیفت معتبر نیست.');return value;},summary=text('summary');if(status==='submitted'&&summary.trim().length<10)throw new HttpError(400,'خلاصهٔ ثبت نهایی حداقل ده نویسه باشد.');
 return {report_date:date,status:String(status),mood,summary,achievements:text('achievements'),blockers:text('blockers'),tomorrow:text('tomorrow'),shift_start:time('shift_start'),shift_end:time('shift_end')};
}
function range(from:string,to:string){pgDay(from);pgDay(to);if(from>to||Date.parse(to)-Date.parse(from)>62*86400000)throw new HttpError(400,'بازهٔ گزارش حداکثر ۶۳ روز باشد.');const dates:string[]=[];for(let time=Date.parse(from);time<=Date.parse(to);time+=86400000)dates.push(new Date(time).toISOString().slice(0,10));return dates;}

export class PostgresDailyReports{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 private read<T>(work:()=>Promise<T>){return this.db.isTransaction()?work():this.db.transaction(work,{isolation:'repeatable read',readOnly:true});}
 private async access(token:string|undefined,branch:number|null,target?:number){
  const actor=await requirePostgresIdentity(this.db,this.schema,token,undefined,branch),id=target??actor.session.user.id;if(id!==actor.session.user.id&&!hasPerm(actor.permissions,'daily_reports.review'))throw new HttpError(403,'مجوز بررسی گزارش کارکنان لازم است.');
  const senior=['owner','admin'].includes(actor.session.user.role),user=(await this.db.query(`SELECT id,name,role,avatar_color,branch_id FROM ${this.q('users')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2 OR $3::boolean AND role IN ('owner','admin'))`,[pgId(id),actor.branchId,senior])).rows[0];if(!user||!senior&&['owner','admin'].includes(String(user.role)))throw new HttpError(404,'کاربر در شعبهٔ مجاز یافت نشد.');return {...actor,targetId:id,user:{id,name:String(user.name),role:String(user.role),avatar_color:String(user.avatar_color??'')},privileged:['owner','admin','manager'].includes(actor.session.user.role)};
 }
 async reviews(token:string|undefined,branch:number|null,query:Record<string,string|undefined>){return this.read(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'daily_reports.review',branch);
  const search=pgText(query.q??'',100)??'',from=query.from?pgDay(query.from):null,to=query.to?pgDay(query.to):null;
  if(from&&to&&from>to)throw new HttpError(400,'بازهٔ تاریخ معتبر نیست.');
  const senior=['owner','admin'].includes(actor.session.user.role);
  const args=[actor.branchId,senior,search,from,to];
  const source=`FROM ${this.q('daily_reports')} r JOIN ${this.q('users')} u ON u.id=r.user_id LEFT JOIN ${this.q('branches')} b ON b.id=r.branch_id`;
  const scope=`r.status='submitted' AND ($1::bigint IS NULL OR r.branch_id=$1) AND ($2::boolean OR u.role NOT IN ('owner','admin'))`;
  const filter=`${scope} AND ($3='' OR strpos(lower(u.name),lower($3))>0 OR strpos(lower(COALESCE(b.name,'')),lower($3))>0) AND ($4::text IS NULL OR r.report_date>=$4) AND ($5::text IS NULL OR r.report_date<=$5)`;
  const total=number((await this.db.query(`SELECT count(*) n ${source} WHERE ${filter}`,args)).rows[0].n),paging=resolvePaging({...query,perPage:undefined},total,20);
  const rows=(await this.db.query(`SELECT r.id,r.report_date,r.worked_minutes,r.ticket_count,u.name employee,b.name branch ${source} WHERE ${filter} ORDER BY r.report_date DESC,r.id DESC LIMIT $6 OFFSET $7`,[...args,paging.perPage,paging.offset])).rows.map(row=>({id:pgId(row.id),date:String(row.report_date),minutes:number(row.worked_minutes),tickets:number(row.ticket_count),employee:String(row.employee),branch:nullableText(row.branch)}));
  const selected=query.report?(await this.db.query(`SELECT r.*,u.name employee,b.name branch ${source} WHERE ${scope} AND r.id=$3`,[actor.branchId,senior,pgId(query.report)])).rows[0]:undefined;
  if(query.report&&!selected)throw new HttpError(404,'گزارش در شعبهٔ مجاز یافت نشد.');
  return {rows,paging,selected:selected?{report:{...presentDailyReport(selected),tickets:reviewTickets(selected.tickets_json)},employee:String(selected.employee),branch:nullableText(selected.branch)}:null};
 });}
 async activity(token:string|undefined,branch:number|null,target:number,date:string):Promise<DayActivity>{
  pgDay(date);return this.read(async()=>{
   const actor=await this.access(token,branch,target),until=new Date(Date.parse(date)+86400000).toISOString().slice(0,10),args=[target,actor.branchId,date,until],bounded=(count:number,max:number)=>{if(count>max)throw new HttpError(409,'فعالیت این روز بیش از ظرفیت یک گزارش است؛ خروجی تفکیک‌شده لازم است.');};
   const times=(await this.db.query(`SELECT te.ticket_id tid,SUM(COALESCE(te.minutes_active,0)) minutes FROM ${this.q('time_entries')} te LEFT JOIN ${this.q('repair_tickets')} t ON t.id=te.ticket_id WHERE te.user_id=$1 AND ($2::bigint IS NULL OR t.branch_id=$2) AND te.started_at>=$3 AND te.started_at<$4 GROUP BY te.ticket_id ORDER BY te.ticket_id LIMIT 2001`,args)).rows;bounded(times.length,2000);
   const changes=(await this.db.query(`SELECT h.ticket_id tid,t.number,s.name to_name,s.color to_color,h.note FROM ${this.q('repair_status_history')} h LEFT JOIN ${this.q('repair_tickets')} t ON t.id=h.ticket_id LEFT JOIN ${this.q('repair_statuses')} s ON s.id=h.to_status WHERE h.user_id=$1 AND ($2::bigint IS NULL OR t.branch_id=$2) AND h.created_at>=$3 AND h.created_at<$4 ORDER BY h.created_at,h.id LIMIT 5001`,args)).rows;bounded(changes.length,5000);
   const minutes=new Map(times.map(row=>[pgId(row.tid),number(row.minutes)])),ids=[...new Set([...minutes.keys(),...changes.map(row=>pgId(row.tid))])];bounded(ids.length,2000);
   const details=(await this.db.query(`SELECT t.id,t.number,concat_ws(' ',c.first_name,c.last_name) customer,concat_ws(' ',d.brand,d.model) device,s.name status,s.color status_color FROM ${this.q('repair_tickets')} t LEFT JOIN ${this.q('customers')} c ON c.id=t.customer_id LEFT JOIN ${this.q('devices')} d ON d.id=t.device_id LEFT JOIN ${this.q('repair_statuses')} s ON s.id=t.status_id WHERE t.id=ANY($1::bigint[])`,[ids])).rows,byId=new Map(details.map(row=>[pgId(row.id),row]));
   const tickets=ids.map(id=>{const row=byId.get(id),actual=minutes.get(id)??0;return {number:String(row?.number??'#'+id),minutes:actual||45,estimated:actual===0,customer:String(row?.customer||'—'),device:String(row?.device||'پذیرش حذف‌شده'),status:String(row?.status??'—'),statusColor:String(row?.status_color??'#71717a')};}).sort((a,b)=>b.minutes-a.minutes);
   const notes=(await this.db.query(`SELECT t.number,n.body FROM ${this.q('repair_notes')} n JOIN ${this.q('repair_tickets')} t ON t.id=n.ticket_id WHERE n.user_id=$1 AND ($2::bigint IS NULL OR t.branch_id=$2) AND n.created_at>=$3 AND n.created_at<$4 AND (n.kind!='private' OR n.user_id=$5 OR $6::boolean) ORDER BY n.created_at DESC,n.id DESC LIMIT 10`,[...args,actor.session.user.id,actor.privileged])).rows.map(row=>({ticket:String(row.number),body:String(row.body??'')}));
   const estimatesApproved=number((await this.db.query(`SELECT count(*) n FROM ${this.q('estimates')} e LEFT JOIN ${this.q('repair_tickets')} t ON t.id=e.ticket_id LEFT JOIN ${this.q('customers')} c ON c.id=e.customer_id WHERE e.created_by=$1 AND ($2::bigint IS NULL OR COALESCE(t.branch_id,c.branch_id)=$2) AND e.created_at>=$3 AND e.created_at<$4 AND e.status='approved'`,args)).rows[0].n);
   const workedMinutes=times.reduce((sum,row)=>sum+BigInt(row.minutes),BigInt(0));return {workedMinutes:number(workedMinutes),ticketCount:tickets.length,tickets,statusChanges:changes.map(row=>({ticket:String(row.number??'#'+row.tid),to:String(row.to_name??'—'),toColor:String(row.to_color??'#71717a'),note:String(row.note??'')})),notes,deliveries:changes.filter(row=>['Delivered','Ready for Pickup'].includes(String(row.to_name))).length,estimatesApproved};
  });
 }
 async overview(token:string|undefined,branch:number|null,target:number,from:string,to:string){
  range(from,to);return this.read(async()=>{
   const actor=await this.access(token,branch,target),until=new Date(Date.parse(to)+86400000).toISOString().slice(0,10),args=[target,actor.branchId,from,until];
   const rows=(await this.db.query(`WITH work AS(SELECT left(te.started_at,10) d,te.ticket_id,COALESCE(te.minutes_active,0) minutes FROM ${this.q('time_entries')} te JOIN ${this.q('repair_tickets')} t ON t.id=te.ticket_id WHERE te.user_id=$1 AND ($2::bigint IS NULL OR t.branch_id=$2) AND te.started_at>=$3 AND te.started_at<$4 UNION ALL SELECT left(h.created_at,10),h.ticket_id,0 FROM ${this.q('repair_status_history')} h JOIN ${this.q('repair_tickets')} t ON t.id=h.ticket_id WHERE h.user_id=$1 AND ($2::bigint IS NULL OR t.branch_id=$2) AND h.created_at>=$3 AND h.created_at<$4) SELECT d,SUM(minutes) minutes,count(DISTINCT ticket_id) tickets FROM work GROUP BY d ORDER BY d`,args)).rows;return new Map(rows.map(row=>[String(row.d),{minutes:number(row.minutes),tickets:number(row.tickets)}]));
  });
 }
 async get(token:string|undefined,branch:number|null,sp:URLSearchParams){return this.read(async()=>{
  const target=sp.has('user_id')?pgId(sp.get('user_id')):undefined,history=sp.get('history'),activity=sp.get('activity');
  if(history){
   pgDay(history);
   const actor=await requirePostgresIdentity(this.db,this.schema,token,undefined,branch),id=target??actor.session.user.id,own=id===actor.session.user.id,senior=['owner','admin'].includes(actor.session.user.role);
   if(!own&&!hasPerm(actor.permissions,'daily_reports.review'))throw new HttpError(403,'مجوز بررسی گزارش کارکنان لازم است.');
   const before=Number(sp.get('before_revision')??Number.MAX_SAFE_INTEGER);if(!Number.isSafeInteger(before)||before<0)throw new HttpError(400,'صفحهٔ سابقه معتبر نیست.');
   const report=(await this.db.query(`SELECT r.id FROM ${this.q('daily_reports')} r JOIN ${this.q('users')} u ON u.id=r.user_id WHERE r.user_id=$1 AND ($2::bigint IS NULL OR r.branch_id=$2) AND r.report_date=$3 AND ($4::boolean OR r.status='submitted' AND ($5::boolean OR u.role NOT IN ('owner','admin')))`,[id,actor.branchId,history,own,senior])).rows[0];
   if(!report)throw new HttpError(404,'گزارش در شعبهٔ مجاز یافت نشد.');
   const versions=(await this.db.query(`SELECT revision,snapshot_json,reason,created_at FROM ${this.q('daily_report_versions')} WHERE report_id=$1 AND revision<$2 AND ($3::boolean OR snapshot_json::jsonb->>'status'='submitted') ORDER BY revision DESC LIMIT 6`,[report.id,before,own])).rows;
   return {versions:versions.slice(0,5).map(row=>({revision:number(row.revision),snapshot:JSON.parse(String(row.snapshot_json)) as Record<string,unknown>,reason:String(row.reason),created_at:String(row.created_at)})),next:versions.length>5?number(versions[4].revision):null};
  }
  const actor=await this.access(token,branch,target),args=[actor.targetId,actor.branchId],own=actor.targetId===actor.session.user.id;
  if(activity){pgDay(activity);const act=await this.activity(token,actor.branchId,actor.targetId,activity),row=(await this.db.query(`SELECT * FROM ${this.q('daily_reports')} WHERE user_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) AND report_date=$3 AND ($4::boolean OR status='submitted')`,[...args,activity,own])).rows[0];return {report:row?presentDailyReport(row):null,activity:act,autoSummary:autoSummary(act)};}
  const from=sp.get('from')??'',to=sp.get('to')??'',days=range(from,to),rows=(await this.db.query(`SELECT * FROM ${this.q('daily_reports')} WHERE user_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) AND report_date BETWEEN $3 AND $4 AND ($5::boolean OR status='submitted') ORDER BY report_date`,[...args,from,to,own])).rows.map(presentDailyReport),today=new Date().toISOString().slice(0,10),streakRows=(await this.db.query(`SELECT report_date FROM ${this.q('daily_reports')} WHERE user_id=$1 AND ($2::bigint IS NULL OR branch_id=$2) AND status='submitted' AND report_date BETWEEN $3 AND $4`,[...args,new Date(Date.parse(today)-119*86400000).toISOString().slice(0,10),today])).rows,submittedDates=new Set(streakRows.map(row=>String(row.report_date)));let streak=0;for(let day=0;day<120;day++){const date=new Date(Date.parse(today)-day*86400000).toISOString().slice(0,10);if(submittedDates.has(date))streak++;else if(day>0)break;}
  const submitted=rows.filter(row=>row.status==='submitted'),totalMinutes=rows.reduce((sum,row)=>sum+BigInt(row.worked_minutes),BigInt(0));return {reports:rows,stats:{submitted:submitted.length,drafts:rows.length-submitted.length,streak,avgMood:submitted.length?submitted.reduce((sum,row)=>sum+row.mood,0)/submitted.length:0,totalMinutes:number(totalMinutes)},days,today,user:actor.user,canWrite:own,canReview:!own};
 });}
 async save(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const body=pgRecord(payload),fields=dailyReportContent(body),identity=await requirePostgresIdentity(this.db,this.schema,token,undefined,branch);if(body.user_id!=null&&pgId(body.user_id)!==identity.session.user.id)throw new HttpError(403,'گزارش و امضا فقط توسط نویسنده ثبت می‌شود.');const target=identity.branchId??identity.session.user.branch_id;if(!target)throw new HttpError(400,'برای ثبت گزارش، شعبه را انتخاب کنید.');
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:undefined,branchId:target,operation:'daily_report.save',key,payload:body},async actor=>{
   await this.access(token,target,actor.session.user.id);const current=(await this.db.query(`SELECT * FROM ${this.q('daily_reports')} WHERE user_id=$1 AND report_date=$2 FOR UPDATE`,[actor.session.user.id,fields.report_date])).rows[0];if(current&&(current.branch_id==null||number(current.branch_id)!==target))throw new HttpError(409,'گزارش به شعبهٔ دیگری تعلق دارد یا انتساب تاریخی آن نیازمند بررسی است.');
   if(current&&(!Number.isSafeInteger(body.revision)||body.revision!==number(current.revision)))throw new HttpError(409,'نسخهٔ گزارش تغییر کرده است؛ اطلاعات را دوباره دریافت کنید.');
   const signature=body.signature_data?String(body.signature_data):null,protectedEvidence=current&&(current.status==='submitted'||current.signature_data),reason=pgText(body.correction_reason,1000)??'';
   if(protectedEvidence&&(fields.status!=='submitted'||body.resign!==true||!signature||signature===current.signature_data||reason.length<10))throw new HttpError(409,'اصلاح گزارش نهایی به امضای تازهٔ نویسنده و دلیل اصلاح نیاز دارد.');
   const signatureError=signature&&signature===current?.signature_data?null:signatureValidationError(signature);if(signatureError)throw new HttpError(400,signatureError);
   const activity=await this.activity(token,target,actor.session.user.id,fields.report_date),tickets=JSON.stringify(activity.tickets);if(tickets.length>1000000)throw new HttpError(409,'گزارش فعالیت بیش از ظرفیت یک سند است.');
   await this.db.query("SELECT set_config('repaid.daily_report_actor',$1,true),set_config('repaid.daily_report_reason',$2,true),set_config('repaid.daily_report_resign',$3,true)",[String(actor.session.user.id),protectedEvidence?reason:'ثبت توسط نویسندهٔ گزارش',body.resign===true?'1':'0']);
   const now=new Date().toISOString(),data={...fields,worked_minutes:activity.workedMinutes,ticket_count:activity.ticketCount,tickets_json:tickets,signature_data:signature??current?.signature_data??null,submitted_at:fields.status==='submitted'?now:current?.submitted_at??null,updated_at:now};
   if(current){const names=Object.keys(data);await this.db.query(`UPDATE ${this.q('daily_reports')} SET ${names.map((name,index)=>name+'=$'+(index+1)).join(',')},revision=revision+1 WHERE id=$${names.length+1}`,[...Object.values(data),current.id]);}
   else{const values={...data,user_id:actor.session.user.id,branch_id:target},names=Object.keys(values);await this.db.query(`INSERT INTO ${this.q('daily_reports')}(${names.join(',')}) VALUES(${names.map((_,index)=>'$'+(index+1)).join(',')})`,Object.values(values));}
   const saved=presentDailyReport((await this.db.query(`SELECT * FROM ${this.q('daily_reports')} WHERE user_id=$1 AND report_date=$2`,[actor.session.user.id,fields.report_date])).rows[0]);return {report:saved,activity,autoSummary:autoSummary(activity)};
  });
 }
}
