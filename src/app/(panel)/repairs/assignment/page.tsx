import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresShellState} from '@/lib/db/pg-shell';
import {hasPerm} from '@/lib/perms-shared';
import {hasPageAccess} from '@/lib/page-permissions';
import { requirePageAccess } from "@/lib/page-access";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { AssignmentClient } from "./assignment-client";

import Link from 'next/link';

export const dynamic = "force-dynamic";

/** کارتابل مدیر شعبه — ارجاع دستگاه‌ها به تعمیرکار */
export default async function AssignmentPage() {
  await requirePageAccess("/repairs/assignment");
  const cookieStore = await cookies();
  const native=Boolean(postgresIntegration());
  const {branch,canRefer}=await(async()=>{
    {const state=await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get('repaid_branch')?.value);if(!state.session)redirect('/login');if(!hasPerm(state.permissions,'repairs.assign'))redirect('/repairs');return {session:state.session,branch:state.scope?.branchId??null,canRefer:hasPageAccess(state.permissions,'/repairs/branch-referrals')};}

  })();
  return (
    <div className="h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4"><div><h1 className="font-bold">داشبورد عمومی تعمیرات</h1><p className="text-xs text-zinc-500">پذیرش‌های بدون تعمیرکار در صف عمومی‌اند؛ بررسی برآورد و تأیید هزینه از کارتابل مسئول پیگیری می‌شود.</p></div><div className="flex flex-wrap gap-2">{canRefer&&<Link className="btn-secondary btn-sm" href="/repairs/branch-referrals">ارجاع بین شعب</Link>}<Link className="btn-secondary btn-sm" href="/workspace">کارتابل شخصی</Link></div></div>
      <AssignmentClient native={native} key={branch ?? "all"} />
    </div>
  );
}
