import type {DatabaseSync} from 'node:sqlite';
import type {Session} from './auth';
import {nextSeq} from './db/schema';
import {HttpError,requirePerm,validate,auditRecord} from './api';
import {assertBranchResource} from './branch-access';
import {recordBranchId} from './branch';
import {atomic} from './db/transaction';
import {captureFinancialDocument} from './accounting-events';
import {requireReceptionCustomerName} from './reception-validation';
import {getStatusByName,addCustomerEvent,encryptSecret,notifyUser,queueStatusNotification} from './repair';
import {registerManagedCase} from './managed-repair';
import {requireAssignmentAuthority,changeRepairAssignment,repairWorkflow} from './repair-workflow';

export function createRepairTicket(db:DatabaseSync,session:Session,input:Record<string,unknown>,cookie?:string){
 requirePerm(session,'repairs.create');
 const str=(key:string,max:number)=>{const value=input[key];if(value==null)return null;if(typeof value!=='string'||value.length>max)throw new HttpError(400,'اطلاعات واردشده معتبر نیست.');return value;};
 const b={customer_id:validate.id(input.customer_id),device_id:validate.id(input.device_id),branch_id:input.branch_id,deposit:input.deposit,diagnostic_fee:input.diagnostic_fee,
 technician_id:input.technician_id==null||input.technician_id===''?null:validate.id(input.technician_id),repair_type:str('repair_type',200),priority:str('priority',20)??'normal',source:str('source',100),problem:str('problem',8000),condition_notes:str('condition_notes',4000),accessories:str('accessories',2000),security_type:str('security_type',30),security_value:str('security_value',2000),security_hint:str('security_hint',1000),estimated_completion:str('estimated_completion',30),group_receipt_id:str('group_receipt_id',100),tags:input.tags,inspection:input.inspection,checklist:input.checklist,custom_answers:input.custom_answers};
 if(!['low','normal','high','urgent'].includes(b.priority))throw new HttpError(400,'اولویت معتبر نیست.');
 assertBranchResource(db,session,cookie,'customer',b.customer_id);assertBranchResource(db,session,cookie,'device',b.device_id);
    const device = db.prepare("SELECT customer_id FROM devices WHERE id = ? AND is_archived=0").get(b.device_id);
    if (!device || device.customer_id !== b.customer_id) {
      throw new HttpError(400,"این دستگاه متعلق به این مشتری نیست.");
    }
    const customer = db.prepare('SELECT first_name,last_name FROM customers WHERE id=?').get(b.customer_id) as {first_name:string;last_name:string}|undefined;
    if(!customer)throw new HttpError(404,'مشتری یافت نشد.');
    requireReceptionCustomerName(customer);

    const statusNew = getStatusByName("New") ?? getStatusByName("Received");
    const branch = recordBranchId(session, cookie);
    if (b.branch_id != null && Number(b.branch_id) !== branch) throw new HttpError(403, "شعبه ثبت پذیرش باید با شعبه فعال یکسان باشد.");
    if (!statusNew) throw new HttpError(503, "وضعیت‌های پذیرش تنظیم نشده‌اند. با مدیر سامانه تماس بگیرید.");
    const deposit = validate.amount(b.deposit ?? 0, "بیعانه");
    if (deposit > 0) requirePerm(session, "payments.create");
    if (b.technician_id) {
      requireAssignmentAuthority(db,session,branch,Number(b.technician_id));
      const technician = db.prepare("SELECT id FROM users WHERE id=? AND is_active=1 AND role IN ('technician','repair_manager') AND branch_id=?").get(b.technician_id, branch);
      if (!technician) throw new HttpError(400, "تعمیرکار فعال این شعبه را انتخاب کنید.");
    }
    return atomic(db, () => {
    const actor=db.prepare('SELECT is_active,role,branch_id FROM users WHERE id=?').get(session.user.id);
    if(!actor||actor.is_active!==1||actor.role!==session.user.role||actor.branch_id!==session.user.branch_id)throw new HttpError(403,'مجوز ثبت‌کننده تغییر کرده است.');
    requirePerm(session,'repairs.create');
    let number = nextSeq("ticket", "R");
    while (db.prepare("SELECT 1 FROM repair_tickets WHERE number = ?").get(number)) {
      number = nextSeq("ticket", "R");
    }

    const answers = b.custom_answers && typeof b.custom_answers === "object" ? JSON.stringify(b.custom_answers) : null;
    const groupId = b.group_receipt_id ?? null;
    // هزینه عیب‌یابی: اگر ثبت‌کننده مقداری وارد نکرده باشد، پیش‌فرض تنظیمات سایت اعمال می‌شود
    const diagFee =
      b.diagnostic_fee != null && b.diagnostic_fee !== ""
        ? validate.amount(b.diagnostic_fee, "هزینه عیب‌یابی")
        : Math.max(0, Math.round(Number((db.prepare("SELECT value FROM settings WHERE key = 'diagnostic_fee'").get() as any)?.value ?? 0) || 0));
    const id = db
      .prepare(
        `INSERT INTO repair_tickets(number, branch_id, customer_id, device_id, repair_type, priority, source, technician_id, status_id, problem, condition_notes, accessories, security_type, security_value_enc, security_hint, estimated_completion, diagnostic_fee, tags, inspection, checklist, custom_answers, group_receipt_id, created_by)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        number, branch, b.customer_id, b.device_id, b.repair_type ?? null, b.priority ?? "normal",
        b.source ?? "حضوری", null, statusNew!.id,
        b.problem ?? null, b.condition_notes ?? null, b.accessories ?? null,
        b.security_type ?? null, b.security_value ? encryptSecret(String(b.security_value)) : null, b.security_hint ?? null,
        b.estimated_completion ?? null, diagFee, JSON.stringify(b.tags ?? []),
        JSON.stringify(b.inspection ?? {}), JSON.stringify(b.checklist ?? []), answers, groupId, session.user.id
      ).lastInsertRowid as number;

    registerManagedCase(db,id,session.user.id);
    if(b.technician_id)changeRepairAssignment(db,session,{ticketId:id,targetId:Number(b.technician_id),expect:null,version:0,workflowRevision:repairWorkflow(db,branch).revision});
    // بیعانه: ثبت سند دریافت در صورت ورود مبلغ
    const dep = deposit;
    if (dep > 0) {
      const payNo = nextSeq("payment", "PMT-");
      const receipt=db.prepare(
        `INSERT INTO payments(number, customer_id, ticket_id, amount, method, notes, branch_id, user_id, direction)
         VALUES(?,?,?,?,?,?,?,?,'in')`
      ).run(payNo, b.customer_id, id, dep, "cash", "بیعانه هنگام پذیرش", branch, session.user.id);
      const paymentId=Number(receipt.lastInsertRowid);
      captureFinancialDocument(db,"payment",paymentId,"receipt",session.user.id,branch);
      auditRecord(db,session, "create", "payment", paymentId, null, { kind: "deposit", amount: dep, ticket_id:id,branch_id:branch });
    }

    db.prepare("INSERT INTO repair_status_history(ticket_id, from_status, to_status, user_id, note) VALUES(?,?,?,?,?)").run(
      id, null, statusNew!.id, session.user.id, "پذیرش ثبت شد"
    );
    queueStatusNotification(Number(id),statusNew!,session.user.id);
    auditRecord(db,session, "create", "repair_ticket", id, null, { number });
    addCustomerEvent(b.customer_id, "repair", `پذیرش ${number} ثبت شد`, b.problem ?? null, session.user.id, id);
    if (b.technician_id) notifyUser(b.technician_id, "پذیرش جدید", `پذیرش ${number} به شما ارجاع شد.`, `/repairs/${id}`);

    return {id:Number(id),number};
    });
}
