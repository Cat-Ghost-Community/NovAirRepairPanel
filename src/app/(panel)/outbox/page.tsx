import {postgresCookieBranch} from '@/lib/db/pg-branch';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresSms} from '@/lib/db/pg-sms';
import { BRANCH_COOKIE } from '@/lib/branch';
import { requirePageAccess } from "@/lib/page-access";

import { OutboxClient } from "./outbox-client";

import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export default async function OutboxPage() {
  const pageSession=await requirePageAccess("/outbox");
  const cookieStore = await cookies();
  const {values,canConfigure}=(await nativeOutbox(cookieStore,pageSession));
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">صف ارسال پیام</h1>
        <p className="text-sm text-zinc-500 mt-0.5">پیام‌های اطلاع‌رسانی مشتریان؛ پس از تنظیم درگاه، ارسال را از همین صف انجام دهید.</p>
      </div>
      <OutboxClient initialSettings={{ ...values }} canConfigure={canConfigure} />
    </div>
  );
}

async function nativeOutbox(store:Awaited<ReturnType<typeof cookies>>,session:Awaited<ReturnType<typeof requirePageAccess>>){const app=await readyApplicationPostgres();return new PostgresSms(app.database,app.schema).pageSettings(store.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,store.get(BRANCH_COOKIE)?.value));}
