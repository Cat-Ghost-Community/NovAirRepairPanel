import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/schema";
import { requireSession, requirePerm, ok, fail, readJson, audit,HttpError } from "@/lib/api";
import {smsTemplateError} from '@/lib/sms-shared';
import {atomic} from '@/lib/db/transaction';

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = requireSession(req);
    requirePerm(session, "communication.manage");
    if(!['owner','admin'].includes(session.user.role))throw new HttpError(403,'ویرایش قالب سراسری فقط توسط مدیر ارشد مجاز است.');
    const { id } = await params;
    const db = getDb();
    const tpl = db.prepare("SELECT * FROM message_templates WHERE id = ?").get(Number(id)) as any;
    if (!tpl) return Response.json({ error: "قالب پیام یافت نشد." }, { status: 404 });

    const body = (await readJson(req)) as Record<string, any>;
    if(body.version!==Number(tpl.version))throw new HttpError(409,'قالب تغییر کرده است؛ تازه‌سازی کنید.');
    const mode=body.mode??tpl.mode,parameters=body.parameters??JSON.parse(tpl.parameters_json??'[]'),providerId=body.provider_template_id??tpl.provider_template_id;
    const error=smsTemplateError(body.body??tpl.body,mode,providerId,parameters);if(error)throw new HttpError(400,error);
    if(body.channel!=null && body.channel!=="sms")return Response.json({error:"در این نسخه فقط اعلان پیامکی پشتیبانی می‌شود."},{status:400});
    const next: Record<string, unknown> = {};
    if(body.name!==undefined){if(typeof body.name!=='string'||!body.name.trim()||body.name.length>120)throw new HttpError(400,'نام قالب معتبر نیست.');next.name=body.name.trim();}
    if(body.mode!==undefined||body.parameters!==undefined||body.provider_template_id!==undefined){next.mode=mode;next.provider_template_id=mode==='verify'?Number(providerId):null;next.parameters_json=JSON.stringify(mode==='verify'?parameters:[]);}
    if (typeof body.body === "string" && body.body.trim()) next.body = body.body.trim();
    if (typeof body.subject === "string") next.subject = body.subject.trim() || null;
    if (typeof body.is_active === "number") next.is_active = body.is_active ? 1 : 0;
    if (body.channel === "sms") next.channel = "sms";

    if (Object.keys(next).length === 0) return Response.json({ error: "تغییری ارسال نشده است." }, { status: 400 });

    const sets = Object.keys(next).map((k) => `${k} = ?`).join(", ");
    return atomic(db,()=>{
    if(!db.prepare(`UPDATE message_templates SET ${sets},version=version+1 WHERE id = ? AND version=?`).run(...(Object.values(next) as any[]), Number(id),body.version).changes)throw new HttpError(409,'قالب تغییر کرده است؛ تازه‌سازی کنید.');
    audit(session, "update", "message_template", Number(id), tpl, next);
    return ok({ ok: true });
    });
  } catch (e) {
    return fail(e);
  }
}
