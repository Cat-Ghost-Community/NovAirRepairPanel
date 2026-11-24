import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresRepairBoard} from '@/lib/db/pg-repair-read';
import { SearchableSelect } from "@/components/searchable-select";

import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";
import { BRANCH_COOKIE } from "@/lib/branch";

import { Pagination } from "@/components/pagination";
import Link from "next/link";
import { BoardClient } from "./board-client";
import { plainRows,faNum } from "@/lib/format";

import { boardHref } from "@/lib/board-shared";

export const dynamic = "force-dynamic";

export default async function BoardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requirePageAccess("/repairs/board");
  const sp=await searchParams;
  const {statuses,tickets,technicians,counts,total,paging,previewLimit,view,activeStatus,workerId,canMove}=await loadBoard(session,await cookies(),sp);

  return (
    <div className="mx-auto flex min-w-0 max-w-[1800px] flex-col gap-4 p-4 sm:p-6">
      <div className="card flex min-w-0 items-center justify-between flex-wrap gap-4 p-4 sm:p-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight">تابلوی وضعیت</h1>
          <p className="page-sub leading-6">نمای کلی، تابلوی ستونی یا فهرست فشرده؛ مسیر کار را متناسب با نیازتان ببینید و مدیریت کنید.</p>
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 flex-wrap">
          <form className="flex flex-1 flex-wrap gap-2 min-w-0">
            <input type="hidden" name="view" value={view} />
            {activeStatus&&<input type="hidden" name="status" value={activeStatus} />}
            {sp.density&&<input type="hidden" name="density" value={sp.density} />}
            <input name="q" defaultValue={sp.q} placeholder="شماره پذیرش، مشتری یا دستگاه…" className="input min-w-0 flex-1 basis-48" aria-label="جستجو در تابلو" />
            <SearchableSelect name="tech" defaultValue={sp.tech ?? ""} className="input w-full sm:!w-44" aria-label="فیلتر تعمیرکار">
              <option value="">همه تعمیرکاران</option>
              {technicians.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </SearchableSelect>
            <button className="btn-secondary btn-sm">فیلتر</button>
            {(sp.q || sp.tech || activeStatus) && <Link href={boardHref(sp,{q:null,tech:null,status:null})} className="btn-ghost btn-sm">پاک‌کردن فیلترها</Link>}
          </form>
          <Link href="/repairs" className="btn-ghost btn-sm">فهرست پذیرش‌ها</Link>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">{[['پذیرش در کل نتایج',counts.reduce((n,c)=>n+Number(c.total),0)],['بدون تعمیرکار',counts.reduce((n,c)=>n+Number(c.unassigned),0)],['گذشته از موعد',counts.reduce((n,c)=>n+Number(c.overdue),0)]].map(([label,count])=><div key={label} className="card min-w-0 p-3 sm:p-4"><p className="text-[11px] leading-5 text-zinc-500 sm:text-xs">{label}</p><p className="mt-2 text-xl font-bold tabular-nums">{faNum(Number(count))}</p></div>)}</div>
        <div className="min-w-0">
          <BoardClient
            key={[view,sp.density,activeStatus,sp.q,sp.tech,...tickets.map(t => `${t.id}:${t.status_id}:${t.work_version??0}`)].join(",")}
            view={view} compact={sp.density==='compact'} activeStatus={activeStatus} query={sp}
            workerId={workerId}
            canMove={canMove}
            statuses={plainRows(statuses.map((s: any) => ({ id: s.id, name: s.name, color: s.color, is_open: s.is_open, total:Number(counts.find(c=>c.status_id===s.id)?.total??0),allowed_next: JSON.parse(s.allowed_next || "[]") })))}
            tickets={plainRows(tickets)}
          />
        </div>
      {total > 0 && previewLimit===null && <div className="card min-w-0 overflow-hidden"><Pagination base="/repairs/board" sp={sp} {...paging} unit="پذیرش" /></div>}
    </div>
  );
}

async function loadBoard(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres();return postgresRepairBoard(app.database,app.schema,cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value),sp);}

// Rank scoped IDs first. Financial balances are loaded only for the bounded visible previews.

}
