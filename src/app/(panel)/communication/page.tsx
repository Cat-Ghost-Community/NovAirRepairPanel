import {postgresCookieBranch} from '@/lib/db/pg-branch';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresSms} from '@/lib/db/pg-sms';
import {requirePostgresIdentity} from '@/lib/db/pg-app-auth';
import {hasPerm} from '@/lib/perms-shared';
import type {Session} from '@/lib/auth';
import {SmsOutbox} from './sms-outbox';
import {SmsAutomation} from './sms-automation';

import { BRANCH_COOKIE } from "@/lib/branch";
import { requirePageAccess } from "@/lib/page-access";

import { SendMessageButton } from "./communication-client";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function CommunicationPage() {
  const pageSession=await requirePageAccess("/communication");
  const cookieStore = await cookies();
  const {initial,canSend,canManage}=await loadCommunication(cookieStore,pageSession);
  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold tracking-tight">مرکز ارتباطات</h1>
          <p className="text-sm text-zinc-500 mt-0.5">
            پیام‌های تغییر وضعیت، قالب‌های ارسال و گزارش درگاه را در این بخش مدیریت کنید.
          </p>
        </div>
        {canSend&&<SendMessageButton templates={initial.templates.filter(t=>t.is_active===1).map(t=>({
          id:Number(t.id),name:t.name==null?null:String(t.name),event:t.event==null?null:String(t.event),body:String(t.body??''),
        }))}/>}
      </div>

      <SmsOutbox canSend={canSend} canReconcile={canManage}/>
      <SmsAutomation initial={JSON.parse(JSON.stringify(initial))} canManage={canManage}/>
    </div>
  );
}

async function loadCommunication(cookieStore:Awaited<ReturnType<typeof cookies>>,pageSession:Session){
 {const app=await readyApplicationPostgres(),token=cookieStore.get('repaid_session')?.value,actor=await requirePostgresIdentity(app.database,app.schema,token,'communication.view',await postgresCookieBranch(app.database,app.schema,pageSession,cookieStore.get(BRANCH_COOKIE)?.value)),initial=await new PostgresSms(app.database,app.schema).configuration(token,actor.branchId);return {initial,canSend:hasPerm(actor.permissions,'communication.send'),canManage:['owner','admin'].includes(actor.session.user.role)&&hasPerm(actor.permissions,'communication.manage')};}

}
