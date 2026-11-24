import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";
import { fmtMoney } from "@/lib/format";
import { InstallmentsClient } from "./installments-client";
import { FilterForm, FilterField, NativeSelect } from "@/components/select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function InstallmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session=await requirePageAccess('/installments'),sp=await searchParams;
  const {installments,unpaidInvoices,totals,fp,total,page,perPage,totalPages,canManage,canReceive}=await loadInstallments(session,await cookies(),sp);

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">مدیریت اقساط</h1>
          <p className="text-sm text-zinc-500 mt-0.5">قسط‌بندی خودکار و دستی، یادآور سررسید، پرداخت قسط</p>
        </div>
        <div className="flex gap-3">
          <div className="kpi min-w-40">
            <div className="kpi-label">مانده اقساط</div>
            <div className="kpi-value">{fmtMoney(totals.remaining)}</div>
          </div>
          <div className="kpi min-w-40">
            <div className="kpi-label">وصول‌شده</div>
            <div className="kpi-value text-emerald-600">{fmtMoney(totals.collected)}</div>
          </div>
        </div>
      </div>

      <FilterForm action="/installments">
        <FilterField label="وضعیت">
          <NativeSelect
            size="sm"
            name="status"
            ariaLabel="وضعیت قسط"
            placeholder="همه"
            defaultValue={fp.status}
            options={[
              { value: "pending", label: "در انتظار" },
              { value: "partially_paid", label: "نیمه‌پرداخت" },
              { value: "paid", label: "پرداخت‌شده" },
            ]}
          />
        </FilterField>
        <FilterField label="سررسید از">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="from" defaultValue={fp.from} />
        </FilterField>
        <FilterField label="سررسید تا">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="to" defaultValue={fp.to} />
        </FilterField>
        <FilterField label="جستجو">
          <input className="input !py-1.5 !text-[13px]" name="q" defaultValue={fp.q} placeholder="نام مشتری یا شماره فاکتور" />
        </FilterField>
        <label className="flex items-center gap-2 pb-1.5 text-[13px]">
          <input type="checkbox" name="overdue" value="1" defaultChecked={fp.overdue === "1"} className="h-4 w-4" />
          فقط سررسید گذشته
        </label>
      </FilterForm>

      <InstallmentsClient
        installments={JSON.parse(JSON.stringify(installments))}
        invoices={JSON.parse(JSON.stringify(unpaidInvoices))}
        canManage={canManage} canReceive={canReceive}
      />

      <div className="mt-3">
        <Pagination base="/installments" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="قسط" />
      </div>
    </div>
  );
}

async function loadInstallments(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres();return new PostgresFinancePages(app.database,app.schema).installments(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get('repaid_branch')?.value),sp);}

// قفل شعبه: قسط از طریق فاکتور متصلش نسبت داده میشود (قسط بدون فاکتور متعلق به همهٔ شعب)

// فیلترها: وضعیت، بازهٔ سررسید، مشتری/فاکتور

}
