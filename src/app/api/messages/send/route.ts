import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/schema";
import { requireSession, requirePerm, ok, fail, readJson, audit,HttpError } from "@/lib/api";
import {activeBranch,BRANCH_COOKIE} from "@/lib/branch";
import {assertBranchResource} from '@/lib/branch-access';
import {durableJsonResponse} from '@/lib/idempotency';
import {smsTicketContext} from '@/lib/sms-events';
import {smsSetting} from '@/lib/sms-provider';
import {renderSms,type SmsParameters} from '@/lib/sms-shared';
import {customerDisplayName} from '@/lib/customer-identity';
import {requireRepairAccess} from '@/lib/repair-access';

export const dynamic = "force-dynamic";

/** ارسال دستی پیام به مشتری — در صف ثبت می‌شود تا سرویس SMS آن را ارسال کند */
export async function POST(req: NextRequest) {
  try {
    const session = requireSession(req);
    requirePerm(session, "communication.send");
    const body = await readJson(req);
    const { customer_id, body: text, channel } = body;
    if (channel != null && channel !== "sms") return Response.json({ error: "فقط اعلان پیامکی پشتیبانی می‌شود؛ چت مشتری فعال نیست." }, { status: 400 });
    if (!customer_id || (!body.template_id&&(typeof text!=='string'||!text.trim()||text.length>2000))) return Response.json({ error: "مشتری و متن پیام معتبر الزامی است." }, { status: 400 });
    const db = getDb();
    const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(Number(customer_id));
    if (!customer) return Response.json({ error: "مشتری یافت نشد." }, { status: 404 });

    const cookie=req.cookies.get(BRANCH_COOKIE)?.value;assertBranchResource(db,session,cookie,'customer',customer_id);
    const scope=activeBranch(session,cookie);let ticketId:number|null=null,branchId=scope.branchId;
    if(body.ticket_number){const ticket=db.prepare('SELECT id,customer_id,branch_id FROM repair_tickets WHERE number=?').get(String(body.ticket_number).trim());if(!ticket||ticket.customer_id!==Number(customer_id))throw new HttpError(404,'پذیرش مشتری یافت نشد.');ticketId=Number(ticket.id);requireRepairAccess(session,ticketId,cookie);branchId=Number(ticket.branch_id);}
    if(branchId==null){const access=db.prepare('SELECT MIN(branch_id) branch_id FROM customer_branch_access WHERE customer_id=? HAVING COUNT(*)=1').get(Number(customer_id));branchId=customer.branch_id==null?access?.branch_id==null?null:Number(access.branch_id):Number(customer.branch_id);}
    if(branchId==null||branchId<1)throw new HttpError(400,'برای پیام دستی، شعبهٔ مشتری را انتخاب کنید.');
    return durableJsonResponse(db,{actorId:session.user.id,branchId,operation:'sms.manual',key:req.headers.get('idempotency-key'),payload:body},()=>{
    let vars:Record<string,string>={customer_name:customerDisplayName(customer),shop:smsSetting(db,'business_name')};
    if(ticketId){const context=smsTicketContext(db,ticketId);if(!context)throw new HttpError(404,'پذیرش یافت نشد.');vars=context.vars;}
    const template=body.template_id?db.prepare("SELECT * FROM message_templates WHERE id=? AND channel='sms' AND is_active=1").get(Number(body.template_id)):null;
    if(body.template_id&&!template)throw new HttpError(400,'قالب فعال پیامک یافت نشد.');
    const parameters=JSON.parse(String(template?.parameters_json??'[]')) as SmsParameters;
    if(template&&!ticketId&&[String(template.body),...parameters.map(p=>p.value)].some(value=>/\{\{(ticket|device|status|amount|link|branch|estimate_number)\}\}/.test(value)))throw new HttpError(400,'برای این قالب، شمارهٔ پذیرش مشتری را وارد کنید.');
    const content=template?renderSms(String(template.body),vars):String(text).trim(),provider=smsSetting(db,'sms_provider');
    const id=Number(db.prepare("INSERT INTO messages(customer_id,ticket_id,direction,channel,body,status,user_id,branch_id,recipient,provider,template_id,payload_json) VALUES(?,?,'out','sms',?,'queued',?,?,?,?,?,?)").run(Number(customer_id),ticketId,content,session.user.id,branchId,String(customer.mobile??''),provider&&provider!=='none'?provider:null,template?.id??null,JSON.stringify({mode:template?.mode??'text',templateId:template?.provider_template_id,parameters:parameters.map(p=>({name:p.name,value:renderSms(p.value,vars)}))})).lastInsertRowid);
    audit(session, "create", "message", id, null, { customer_id, channel });
    return ok({ id });
    });
  } catch (e) {
    return fail(e);
  }
}
