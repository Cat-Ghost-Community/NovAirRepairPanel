import {SmsOutbox} from './sms-outbox';
import {SmsAutomation} from './sms-automation';
import {resolvedSmsRules} from '@/lib/sms-events';
import { activeBranch, BRANCH_COOKIE } from "@/lib/branch";
import { requirePageAccess } from "@/lib/page-access";
import { getDb } from "@/lib/db/schema";
import { SendMessageButton } from "./communication-client";
import { getSessionByToken, canUser } from "@/lib/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function CommunicationPage() {
  await requirePageAccess("/communication");
  const cookieStore = await cookies();
  const session = getSessionByToken(cookieStore.get("repaid_session")?.value);
  if (!session) redirect("/login");
  if (!canUser(session, "communication.view")) redirect("/");
  const db = getDb();
  const branch = activeBranch(session,cookieStore.get(BRANCH_COOKIE)?.value).branchId;
  const customers = (db.prepare("SELECT id, first_name, last_name, mobile FROM customers WHERE (? IS NULL OR id IN (SELECT customer_id FROM customer_branch_access WHERE branch_id=?)) ORDER BY first_name LIMIT 500").all(branch,branch) as any[]).map((c) => ({ id: c.id, first_name: c.first_name, last_name: c.last_name, mobile: c.mobile }));

  const initial={templates:db.prepare("SELECT * FROM message_templates WHERE channel='sms' ORDER BY id").all(),rules:resolvedSmsRules(db)};
  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold tracking-tight">مرکز ارتباطات</h1>
          <p className="text-sm text-zinc-500 mt-0.5">
            پیام‌های تغییر وضعیت، قالب‌های ارسال و گزارش درگاه را در این بخش مدیریت کنید.
          </p>
        </div>
        {canUser(session,'communication.send')&&<SendMessageButton customers={customers} templates={JSON.parse(JSON.stringify(initial.templates.filter(t=>t.is_active===1)))}/>}
      </div>

      <SmsOutbox canSend={canUser(session,'communication.send')} canReconcile={['owner','admin'].includes(session.user.role)&&canUser(session,'communication.manage')}/>
      <SmsAutomation initial={JSON.parse(JSON.stringify(initial))} canManage={['owner','admin'].includes(session.user.role)&&canUser(session,'communication.manage')}/>
    </div>
  );
}
