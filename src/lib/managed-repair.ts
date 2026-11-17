import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {canUser,canForUser,type Session} from './auth';
import {HttpError,auditRecord,requirePerm} from './api';
import {atomic} from './db/transaction';
import {durableOperation} from './idempotency';
import {requireRepairAccess} from './repair-access';
import {transitionTicket} from './repair';
import {moveStock} from './inventory';
import {MANAGED_STAGES,type ManagedStage} from './managed-repair-shared';
import {changeRepairAssignment} from './repair-workflow';
import {multiplyRial,sumRial,rial} from './money';

type Row=Record<string,unknown>;
export function managedCase(db:DatabaseSync,id:number){return db.prepare('SELECT * FROM managed_repair_cases WHERE ticket_id=?').get(id);}
export function managedController(db:DatabaseSync,session:Session,branch:number){
 if(!['owner','admin'].includes(session.user.role)&&session.user.branch_id!==branch)return false;
 return canUser(session,'repairs.assign')&&(['owner','admin','manager','repair_manager'].includes(session.user.role)||!!db.prepare('SELECT 1 FROM repair_workflow_supervisors WHERE user_id=? AND branch_id=?').get(session.user.id,branch));
}
function event(db:DatabaseSync,id:number,actor:number|null,action:string,from:unknown,to:ManagedStage,note:string|null){
 const row=managedCase(db,id);
 const ticket=db.prepare('SELECT branch_id,number,technician_id,technician2_id FROM repair_tickets WHERE id=?').get(id);
 if(!ticket)throw new HttpError(404,'ثبت سابقهٔ تحویل بدون پروندهٔ معتبر ممکن نیست.');
 const initiator=actor==null?null:db.prepare('SELECT name,role FROM users WHERE id=?').get(actor);
 const recipientId=to==='diagnosis'||to==='repair'?ticket.technician_id:to==='owner_review'?row?.approver_id:['manager_review','approved_queue'].includes(to)?row?.manager_id:null;
 const recipient=recipientId==null?null:db.prepare('SELECT id,name,role FROM users WHERE id=?').get(Number(recipientId));
 db.prepare('INSERT INTO managed_repair_events(ticket_id,actor_id,actor_name,actor_role,action,from_stage,to_stage,note,estimate_id,recipient_id,recipient_name,recipient_role) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,actor,initiator?.name==null?null:String(initiator.name),initiator?.role==null?null:String(initiator.role),action,from==null?null:String(from),to,note,row?.estimate_id==null?null:Number(row.estimate_id),recipient?.id==null?null:Number(recipient.id),recipient?.name==null?null:String(recipient.name),recipient?.role==null?null:String(recipient.role));
 const recipients=to==='diagnosis'||to==='repair'?[ticket.technician_id,ticket.technician2_id]:to==='owner_review'||to==='customer_approval'?[row?.approver_id]:to==='reception'?db.prepare("SELECT id FROM users WHERE branch_id=? AND is_active=1 AND role='reception'").all(Number(ticket.branch_id)).map(user=>user.id):row?.manager_id!=null?[row.manager_id]:db.prepare("SELECT id FROM users WHERE branch_id=? AND is_active=1 AND role IN ('repair_manager','manager')").all(Number(ticket.branch_id)).map(user=>user.id);
 for(const user of new Set(recipients.filter(value=>value!=null).map(Number))){
  const recipient=db.prepare('SELECT role FROM users WHERE id=? AND is_active=1').get(user);
  if(user===actor||!recipient||!canForUser(String(recipient.role),'repairs.view',user))continue;
  db.prepare('INSERT INTO notifications(user_id,title,body,link,branch_id) VALUES(?,?,?,?,?)').run(user,'ارجاع پروندهٔ تعمیر',String(ticket.number)+' · '+MANAGED_STAGES[to],'/repairs/'+id,Number(ticket.branch_id));
 }
}
export function registerManagedCase(db:DatabaseSync,id:number,actor:number|null){
 const ticket=db.prepare('SELECT branch_id FROM repair_tickets WHERE id=?').get(id);
 if(!ticket||db.prepare('SELECT mode FROM branch_repair_workflows WHERE branch_id=?').get(Number(ticket.branch_id))?.mode!=='managed')return;
 if(db.prepare("INSERT OR IGNORE INTO managed_repair_cases(ticket_id,stage) VALUES(?,'general')").run(id).changes)event(db,id,actor,'intake',null,'general',null);
}
export function assertManagedAssignment(db:DatabaseSync,id:number){
 const row=managedCase(db,id);if(row&&!['general','approved_queue','diagnosis','repair'].includes(String(row.stage)))throw new HttpError(409,'پرونده در مرحلهٔ بررسی یا تأیید است؛ ابتدا آن را از کارتابل به مرحلهٔ مجاز برگردانید.');
 if(row?.stage==='approved_queue'||row?.stage==='repair')assertManagedQuote(db,id,true);
}
export function afterManagedAssignment(db:DatabaseSync,id:number,session:Session){
 const row=managedCase(db,id);if(!row)return;
 const next=row.stage==='general'?'diagnosis':row.stage==='approved_queue'?'repair':String(row.stage) as ManagedStage;
 db.prepare("UPDATE managed_repair_cases SET stage=?,manager_id=?,version=version+1,updated_at=datetime('now') WHERE ticket_id=?").run(next,session.user.id,id);
 event(db,id,session.user.id,'assign',row.stage,next,null);
}
export function quoteFingerprint(db:DatabaseSync,id:number,estimateId:number){
 const estimate=db.prepare('SELECT id,ticket_id,customer_id,device_id,version,subtotal,discount,tax,total,deposit,valid_until FROM estimates WHERE id=? AND ticket_id=?').get(estimateId,id);
 if(!estimate)throw new HttpError(409,'برآورد معتبر این پرونده یافت نشد.');
 const ticket=db.prepare('SELECT estimate_id,customer_id,device_id,diagnostic_fee FROM repair_tickets WHERE id=?').get(id);
 if(ticket?.estimate_id!==estimateId||ticket.customer_id!==estimate.customer_id||ticket.device_id!==estimate.device_id)throw new HttpError(409,'نسخه یا مالک برآورد تغییر کرده است؛ تأیید تازه لازم است.');
 const lines=db.prepare('SELECT id,kind,ref_id,name,qty,unit_price,total FROM estimate_items WHERE estimate_id=? ORDER BY id').all(estimateId);
 const work=db.prepare('SELECT id,kind,ref_id,name,qty,unit_price,warranty_days FROM ticket_items WHERE ticket_id=? ORDER BY id').all(id);
 if(!lines.length)throw new HttpError(409,'برآورد باید اقلام هزینه داشته باشد.');
 const expected=work.map(line=>({kind:line.kind,ref_id:line.ref_id,name:line.name,qty:line.qty,unit_price:line.unit_price,total:multiplyRial(Number(line.unit_price),Number(line.qty))}));
 if(Number(ticket.diagnostic_fee)>0)expected.push({kind:'fee',ref_id:null,name:'هزینه عیب‌یابی',qty:1,unit_price:ticket.diagnostic_fee,total:Number(ticket.diagnostic_fee)});
 const quoted=lines.map(line=>({kind:line.kind,ref_id:line.ref_id,name:line.name,qty:line.qty,unit_price:line.unit_price,total:line.total}));
 const subtotal=sumRial(expected.map(line=>line.total)),discount=rial(estimate.discount??0),tax=rial(estimate.tax??0);
 if(JSON.stringify(expected)!==JSON.stringify(quoted)||subtotal!==estimate.subtotal||discount>subtotal||sumRial([subtotal-discount,tax])!==estimate.total)throw new HttpError(409,'اقلام یا جمع برآورد با پرونده یکسان نیست؛ پیش‌نویس تازه بسازید.');
 return createHash('sha256').update(JSON.stringify({estimate,ticket,lines,work})).digest('hex');
}
export function assertManagedQuote(db:DatabaseSync,id:number,customerApproved=false){
 const row=managedCase(db,id);if(!row)return;
 if(!row.estimate_id||!row.internal_approved_by||!row.estimate_hash||quoteFingerprint(db,id,Number(row.estimate_id))!==row.estimate_hash)throw new HttpError(409,'هزینه یا اقلام پس از بررسی تغییر کرده‌اند؛ تأیید داخلی و مشتری باید تجدید شود.');
 const estimate=db.prepare('SELECT status,approved_at,signature_data FROM estimates WHERE id=?').get(Number(row.estimate_id));
 if(customerApproved&&(estimate?.status!=='approved'||!estimate.approved_at||!estimate.signature_data))throw new HttpError(409,'تعمیر فقط پس از تأیید داخلی و امضای مشتری مجاز است.');
}
export function assertManagedWrite(db:DatabaseSync,session:Session,id:number,path:string){
 const row=managedCase(db,id);if(!row)return;
 if(!/\/(start|time|diagnosis|checklist|items|qc|estimate)(\/|$)/.test(path))return;
 if(!['diagnosis','repair'].includes(String(row.stage)))throw new HttpError(409,'پرونده تحویل مرحلهٔ دیگری شده است؛ تغییر فنی یا هزینه در این مرحله مجاز نیست.');
 const ticket=db.prepare('SELECT technician_id,technician2_id FROM repair_tickets WHERE id=?').get(id);
 if(session.user.role!=='owner'&&ticket?.technician_id!==session.user.id&&ticket?.technician2_id!==session.user.id)throw new HttpError(403,'ثبت کار فنی و هزینه فقط برای تعمیرکار ارجاع‌شده مجاز است.');
 if(row.stage==='repair'){
  assertManagedQuote(db,id,true);
  if(/\/(items|estimate)(\/|$)/.test(path))throw new HttpError(409,'هزینهٔ مصوب قفل است؛ برای کار اضافی، بازبینی برآورد را درخواست کنید.');
 }
}
export function assertManagedStatus(db:DatabaseSync,id:number,to:string){
 const row=managedCase(db,id);if(!row)return;
 if(['In Repair','Quality Control','Waiting for Parts','Returned for Rework'].includes(to)){if(row.stage!=='repair')throw new HttpError(409,'پرونده هنوز برای تعمیر تأیید و ارجاع نشده است.');assertManagedQuote(db,id,true);}
 if(to==='Approved'){if(!['approved_queue','repair'].includes(String(row.stage)))throw new HttpError(409,'تأیید هزینه از مسیر کارتابل و امضای مشتری انجام می‌شود.');assertManagedQuote(db,id,true);}
 if(['Ready for Pickup','Delivered'].includes(to)&&row.stage!=='reception')throw new HttpError(409,'ابتدا تعمیرکار باید دستگاه را به پذیرش تحویل دهد.');
 if(['Diagnosing','Waiting for Diagnosis'].includes(to)&&row.stage!=='diagnosis')throw new HttpError(409,'پرونده در مرحلهٔ عیب‌یابی نیست.');
 if(to==='Estimate Prepared'&&!['manager_review','owner_review'].includes(String(row.stage)))throw new HttpError(409,'برآورد را از مسیر تحویل به مدیر ارسال کنید.');
 if(to==='Waiting for Customer Approval'&&row.stage!=='customer_approval')throw new HttpError(409,'ابتدا تأیید داخلی هزینه لازم است.');
}
function stopTimers(db:DatabaseSync,id:number,confirmed:unknown){
 const timers=db.prepare('SELECT id,started_at FROM time_entries WHERE ticket_id=? AND ended_at IS NULL').all(id);
 if(timers.length&&confirmed!==true)throw new HttpError(409,'توقف زمان‌سنج‌های باز و تحویل کار را تأیید کنید.');
 for(const timer of timers){const date=String(timer.started_at).replace(' ','T'),started=Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(date)?date:date+'Z');if(!Number.isFinite(started)||started>Date.now())throw new HttpError(409,'زمان‌سنج نامعتبر نیازمند بررسی است.');}
 db.prepare("UPDATE time_entries SET ended_at=datetime('now'),minutes_active=MAX(1,CAST(ROUND((julianday('now')-julianday(started_at))*1440) AS INTEGER)) WHERE ticket_id=? AND ended_at IS NULL").run(id);
}
export function activateManagedItems(db:DatabaseSync,id:number,actor:number){
 if(managedCase(db,id)?.stage!=='repair')return;
 assertManagedQuote(db,id,true);
 for(const item of db.prepare('SELECT * FROM ticket_items WHERE ticket_id=? AND consumed=0 ORDER BY id').all(id)){
  if(item.kind==='part'){
   const part=db.prepare('SELECT avg_cost,purchase_price FROM parts WHERE id=? AND is_active=1').get(Number(item.ref_id));if(!part)throw new HttpError(409,'قطعهٔ مصوب در کاتالوگ فعال موجود نیست.');
   const cost=Number(part.avg_cost??part.purchase_price??0),branch=Number(db.prepare('SELECT branch_id FROM repair_tickets WHERE id=?').get(id)?.branch_id);
   db.prepare('UPDATE ticket_items SET consumed=1,cost=? WHERE id=?').run(cost,Number(item.id));
   moveStock({part_id:Number(item.ref_id),qty:-Number(item.qty),type:'repair_consumption',ref_type:'ticket_item',ref_id:Number(item.id),unit_cost:cost,user_id:actor,branch_id:branch,note:'مصرف اقلام پس از تأیید برآورد'});
  }else db.prepare('UPDATE ticket_items SET consumed=1 WHERE id=?').run(Number(item.id));
 }
}
export function managedAction(db:DatabaseSync,session:Session,id:number,input:Row,key:unknown,cookie?:string){
 return atomic(db,()=>{
  requireRepairAccess(session,id,cookie);requirePerm(session,'repairs.view');
  const ticket=db.prepare('SELECT * FROM repair_tickets WHERE id=?').get(id);if(!ticket)throw new HttpError(404,'پرونده یافت نشد.');
  const active=db.prepare('SELECT role,branch_id,is_active FROM users WHERE id=?').get(session.user.id);
  if(!active||active.is_active!==1||active.role!==session.user.role||active.branch_id!==session.user.branch_id)throw new HttpError(409,'حساب شما تغییر کرده است؛ دوباره وارد شوید.');
  return durableOperation(db,{actorId:session.user.id,branchId:Number(ticket.branch_id),operation:'repair.handoff',key,payload:{id,...input}},()=>{
   let row=managedCase(db,id);const manager=managedController(db,session,Number(ticket.branch_id)),action=String(input.action),note=typeof input.note==='string'?input.note.trim():'';
   if(note.length>2000)throw new HttpError(400,'شرح تحویل بیش از حد طولانی است.');
   if(action==='adopt'){
    if(!manager||row)throw new HttpError(409,'پرونده قبلاً وارد مسیر جدید شده است یا مجوز مدیریت ندارید.');
    if(note.length<5)throw new HttpError(400,'دلیل ورود پروندهٔ قدیمی به مسیر جدید الزامی است.');
    if(ticket.delivered_at||db.prepare('SELECT category FROM repair_statuses WHERE id=?').get(Number(ticket.status_id))?.category==='closed')throw new HttpError(409,'پروندهٔ بسته به مسیر جدید منتقل نمی‌شود.');
    stopTimers(db,id,input.pause_timers);
    registerManagedCase(db,id,session.user.id);row=managedCase(db,id);if(!row)throw new HttpError(409,'مسیر مدیریتی این شعبه فعال نیست.');
    event(db,id,session.user.id,'adopt',null,'general',note);return {ok:true};
   }
   if(!row)throw new HttpError(409,'این پرونده هنوز در مسیر جدید ثبت نشده است.');
   if(input.version!==row.version)throw new HttpError(409,'مرحلهٔ پرونده تغییر کرده است؛ صفحه را تازه کنید.');
   const closed=db.prepare('SELECT s.category FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(id);if(closed?.category==='closed')throw new HttpError(409,'پرونده بسته است.');
   const tech=ticket.technician_id===session.user.id||ticket.technician2_id===session.user.id;
   if(action==='assign'){
    if(!manager)throw new HttpError(403,'مجوز ارجاع ندارید.');
    const revision=Number(db.prepare('SELECT revision FROM branch_repair_workflows WHERE branch_id=?').get(Number(ticket.branch_id))?.revision??0);
    return changeRepairAssignment(db,session,{ticketId:id,targetId:Number(input.technician_id),expect:ticket.technician_id==null?null:Number(ticket.technician_id),version:Number(ticket.assignment_version),workflowRevision:revision,reason:note,pauseTimers:input.pause_timers===true});
   }
   let next:ManagedStage,status:string|undefined;
   if(action==='submit_estimate'){
    if(!tech||row.stage!=='diagnosis')throw new HttpError(403,'تحویل برآورد فقط توسط تعمیرکار مسئول و پس از عیب‌یابی مجاز است.');
    const source=db.prepare('SELECT estimate_id,diagnosis FROM repair_tickets WHERE id=?').get(id);
    if(!source?.estimate_id||String(source.diagnosis??'').trim().length<3)throw new HttpError(409,'عیب‌یابی و برآورد را ابتدا ثبت کنید.');
    if(db.prepare('SELECT status FROM estimates WHERE id=?').get(Number(source.estimate_id))?.status!=='draft')throw new HttpError(409,'نسخهٔ پیش‌نویس تازه لازم است.');
    stopTimers(db,id,input.pause_timers);quoteFingerprint(db,id,Number(source.estimate_id));
    db.prepare('UPDATE managed_repair_cases SET estimate_id=? WHERE ticket_id=?').run(Number(source.estimate_id),id);next='manager_review';status='Estimate Prepared';
   }else if(action==='forward'){
    if(!manager||row.stage!=='manager_review')throw new HttpError(403,'ابتدا مدیر تعمیرات باید برآورد را بررسی کند.');
    const target=Number(input.approver_id),user=db.prepare('SELECT id,role,branch_id FROM users WHERE id=? AND is_active=1').get(target);
    if(!user||!canForUser(String(user.role),'approvals.repair_estimate',target)||!canForUser(String(user.role),'repairs.view',target)||!['owner','admin'].includes(String(user.role))&&user.branch_id!==ticket.branch_id||target===ticket.technician_id||target===ticket.technician2_id)throw new HttpError(400,'مسئول مستقل و مجاز تأیید هزینه را انتخاب کنید.');
    if(!row.estimate_id||db.prepare('SELECT status FROM estimates WHERE id=?').get(Number(row.estimate_id))?.status!=='draft')throw new HttpError(409,'نسخهٔ تازهٔ برآورد برای بررسی لازم است.');
    const hash=quoteFingerprint(db,id,Number(row.estimate_id));
    db.prepare('UPDATE managed_repair_cases SET manager_id=?,approver_id=?,estimate_hash=?,internal_approved_by=NULL,internal_approved_at=NULL WHERE ticket_id=?').run(session.user.id,target,hash,id);next='owner_review';
   }else if(action==='approve_cost'){
    requirePerm(session,'approvals.repair_estimate');
    if(row.stage!=='owner_review'||row.approver_id!==session.user.id||tech)throw new HttpError(403,'این برآورد برای تأیید مستقل به شما ارجاع نشده است.');
    if(!row.estimate_id||quoteFingerprint(db,id,Number(row.estimate_id))!==row.estimate_hash)throw new HttpError(409,'برآورد تغییر کرده است؛ بررسی تازه لازم است.');
    const expiry=db.prepare('SELECT valid_until FROM estimates WHERE id=?').get(Number(row.estimate_id))?.valid_until;
    if(expiry&&String(expiry).slice(0,10)<new Date().toISOString().slice(0,10))throw new HttpError(409,'برآورد منقضی شده است؛ نسخهٔ تازه برای بررسی لازم است.');
    db.prepare("UPDATE managed_repair_cases SET internal_approved_by=?,internal_approved_at=datetime('now') WHERE ticket_id=?").run(session.user.id,id);
    if(!db.prepare("UPDATE estimates SET status='sent' WHERE id=? AND status='draft'").run(Number(row.estimate_id)).changes)throw new HttpError(409,'وضعیت برآورد تغییر کرده است؛ بررسی تازه لازم است.');next='customer_approval';status='Waiting for Customer Approval';
   }else if(action==='return_diagnosis'){
    if(!manager||!['manager_review','approved_queue'].includes(String(row.stage))||note.length<5)throw new HttpError(403,'بازگشت برای اصلاح فقط با شرح و تصمیم مدیر تعمیرات مجاز است.');
    db.prepare('UPDATE managed_repair_cases SET estimate_id=NULL,estimate_hash=NULL,internal_approved_by=NULL,internal_approved_at=NULL,approver_id=NULL WHERE ticket_id=?').run(id);next='diagnosis';status='Diagnosing';
   }else if(action==='recall'){
    if(!manager||!['owner_review','customer_approval'].includes(String(row.stage))||note.length<5)throw new HttpError(403,'بازپس‌گیری بررسی فقط با تصمیم مستند مدیر تعمیرات مجاز است.');next='manager_review';
   }else if(action==='reject_cost'){
    requirePerm(session,'approvals.repair_estimate');if(row.stage!=='owner_review'||row.approver_id!==session.user.id||note.length<5)throw new HttpError(403,'دلیل رد برآورد و مسئول تأیید معتبر لازم است.');next='manager_review';
   }else if(action==='request_revision'){
    if(!tech||row.stage!=='repair'||note.length<5)throw new HttpError(403,'درخواست بازبینی باید توسط تعمیرکار مسئول و با شرح باشد.');stopTimers(db,id,input.pause_timers);next='manager_review';
   }else if(action==='finish_repair'){
    if(!tech||row.stage!=='repair'||note.length<5)throw new HttpError(403,'شرح کار انجام‌شده و تعمیرکار مسئول برای تحویل به پذیرش لازم است.');
    const statusName=db.prepare('SELECT s.name FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(id)?.name;
    if(!['In Repair','Quality Control'].includes(String(statusName)))throw new HttpError(409,'ابتدا کار تعمیر را شروع کنید.');
    activateManagedItems(db,id,session.user.id);stopTimers(db,id,input.pause_timers);next='reception';status='Ready for Pickup';
   }else throw new HttpError(400,'عملیات تحویل معتبر نیست.');
   db.prepare("UPDATE managed_repair_cases SET stage=?,version=version+1,updated_at=datetime('now') WHERE ticket_id=?").run(next,id);
   if(status)transitionTicket(id,status,session.user.id,note||MANAGED_STAGES[next],{bypassValidation:true});
   event(db,id,session.user.id,action,row.stage,next,note||null);auditRecord(db,session,action,'repair_handoff',id,{stage:row.stage,version:row.version},{stage:next,note,branch_id:ticket.branch_id});
   return {ok:true,stage:next};
  });
 });
}
export function assertManagedCustomerResponse(db:DatabaseSync,estimate:Row){
 const row=managedCase(db,Number(estimate.ticket_id));if(!row)return false;
 const ticket=db.prepare('SELECT t.branch_id,s.category FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(Number(estimate.ticket_id));
 if(!ticket||ticket.category==='closed')throw new HttpError(409,'پرونده بسته است؛ تأیید آنلاین آن فعال نیست.');
 if(row.stage!=='customer_approval'||row.estimate_id!==estimate.id)throw new HttpError(409,'این نسخه دیگر برای تأیید مشتری فعال نیست.');
 assertManagedQuote(db,Number(estimate.ticket_id));
 const actor=db.prepare('SELECT role,branch_id FROM users WHERE id=? AND is_active=1').get(Number(row.internal_approved_by));
 const branch=ticket.branch_id;
 if(!actor||!canForUser(String(actor.role),'approvals.repair_estimate',Number(row.internal_approved_by))||!['owner','admin'].includes(String(actor.role))&&actor.branch_id!==branch)throw new HttpError(409,'مجوز تأییدکننده تغییر کرده است؛ بررسی داخلی تازه لازم است.');
 return true;
}
export function managedCustomerResponse(db:DatabaseSync,estimate:Row,approved:boolean,name:string){
 const id=Number(estimate.ticket_id),row=managedCase(db,id);if(!row)return;
 const next=approved?'approved_queue':'manager_review';
 db.prepare("UPDATE managed_repair_cases SET stage=?,version=version+1,updated_at=datetime('now') WHERE ticket_id=?").run(next,id);
 if(approved)transitionTicket(id,'Approved',Number(row.internal_approved_by),'تأیید برآورد و امضا توسط مشتری',{bypassValidation:true});
 event(db,id,null,approved?'customer_approved':'customer_rejected',row.stage,next,name);
}
