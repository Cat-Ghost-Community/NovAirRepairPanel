import {postgresCookieBranch} from '@/lib/db/pg-branch';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresReportBuilder} from '@/lib/db/pg-report-builder';
import type {Session} from '@/lib/auth';
import { requirePageAccess } from "@/lib/page-access";

import { ReportBuilderClient } from "./report-builder-client";

import { cookies } from "next/headers";

import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

export default async function ReportBuilderPage() {
  const pageSession=await requirePageAccess("/report-builder");
  const cookieStore = await cookies();
  const saved=await loadReports(cookieStore,pageSession);
  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">گزارش‌ساز</h1>
        <p className="text-sm text-zinc-500 mt-0.5">گزارش دلخواه خود را بسازید: منبع داده، ستون‌ها، فیلتر و بازه تاریخ — سپس ذخیره یا خروجی بگیرید</p>
      </div>
      <ReportBuilderClient saved={JSON.parse(JSON.stringify(saved))} />
    </div>
  );
}

async function loadReports(cookieStore:Awaited<ReturnType<typeof cookies>>,pageSession:Session){
 {const app=await readyApplicationPostgres();return (await new PostgresReportBuilder(app.database,app.schema).catalog(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,pageSession,cookieStore.get(BRANCH_COOKIE)?.value))).saved;}

}
