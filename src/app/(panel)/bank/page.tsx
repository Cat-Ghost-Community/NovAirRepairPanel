
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fmtMoney } from "@/lib/format";
import { BankClient } from "./bank-client";
import { FilterForm, FilterField, NativeSelect } from "@/components/select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/bank");
  const sp=await searchParams;
  const {accounts,txns,txnCount,page,perPage,totalPages,fp,total,canManage}=await loadFinancePage(await cookies(),sp);

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">حساب‌های بانکی</h1>
          <p className="text-sm text-zinc-500 mt-0.5">موجودی، واریز، برداشت، انتقال و تسویه کارتخوان</p>
        </div>
        <div className="kpi min-w-0 max-w-full w-full sm:w-auto sm:min-w-44">
          <div className="kpi-label">موجودی کل</div>
          <div className={`kpi-value [overflow-wrap:anywhere] ${total!=null&&(total>BigInt(1e12)||total< -BigInt(1e12))?'!text-[clamp(1rem,5vw,1.5rem)]':''}`}>{total==null?'نیازمند بررسی مانده':fmtMoney(total)}</div>
        </div>
      </div>

      <FilterForm action="/bank">
        <FilterField label="حساب">
          <NativeSelect
            size="sm"
            name="account"
            ariaLabel="حساب بانکی"
            placeholder="همه حساب‌ها"
            defaultValue={fp.account}
            options={(accounts as any[]).map((a) => ({ value: String(a.id), label: String(a.name) }))}
          />
        </FilterField>
        <FilterField label="نوع تراکنش">
          <NativeSelect
            size="sm"
            name="type"
            ariaLabel="نوع تراکنش"
            placeholder="همه"
            defaultValue={fp.type}
            options={[
              { value: "deposit", label: "واریز" },
              { value: "withdraw", label: "برداشت" },
              { value: "transfer_in", label: "انتقال ورودی" },
              { value: "transfer_out", label: "انتقال خروجی" },
              { value: "pos_settlement", label: "تسویه کارتخوان" },
            ]}
          />
        </FilterField>
        <FilterField label="تاریخ از">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="from" defaultValue={fp.from} />
        </FilterField>
        <FilterField label="تاریخ تا">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="to" defaultValue={fp.to} />
        </FilterField>
        <FilterField label="جستجو">
          <input className="input !py-1.5 !text-[13px]" name="q" defaultValue={fp.q} placeholder="شرح یا شماره پیگیری" />
        </FilterField>
      </FilterForm>

      <BankClient
        canManage={canManage}
        accounts={JSON.parse(JSON.stringify(accounts))}
        txns={JSON.parse(JSON.stringify(txns))}
      />

      <div className="mt-3">
        <Pagination base="/bank" sp={sp} page={page} totalPages={totalPages} total={txnCount} perPage={perPage} unit="تراکنش" />
      </div>
    </div>
  );
}

async function loadFinancePage(cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get('repaid_branch')?.value);if(!state.session||!['owner','admin'].includes(state.session.user.role))redirect('/finance');const {database,schema}=await readyApplicationPostgres();return new PostgresFinancePages(database,schema).bank(token,state.scope?.branchId??null,sp);}

// فیلترها: حساب، نوع تراکنش و بازهٔ تاریخ

// Each register amount is a safe integer; a company aggregate need not fit
  // that per-document range. Never let SQL/Number rounding lose the last rial.

}
