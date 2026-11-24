
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";

import { ChecksClient } from "./checks-client";
import { FilterForm, FilterField, NativeSelect } from "@/components/select";
import { Pagination } from "@/components/pagination";

export const dynamic = "force-dynamic";

const STATUS_FA: Record<string, string> = {
  in_hand: "در دست",
  passed: "وصول‌شده",
  bounced: "برگشتی",
  transferred_spend: "خرج‌شده",
  deposited: "خوابانده به بانک",
  returned_to_bank: "برگشت به بانک",
};

export default async function ChecksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/checks");
  const sp=await searchParams;
  const {checks,accounts,summary,total,page,perPage,totalPages,filterParams}=await loadFinancePage(await cookies(),sp);

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">مدیریت چک‌ها</h1>
          <p className="text-sm text-zinc-500 mt-0.5">چک‌های دریافتی و پرداختی، وصول، برگشت، خرج و خواباندن به بانک</p>
        </div>
      </div>

      <FilterForm action="/checks">
        <FilterField label="نوع سند">
          <NativeSelect
            size="sm"
            name="kind"
            ariaLabel="نوع سند"
            placeholder="همه"
            defaultValue={filterParams.kind}
            options={[{ value: "received", label: "دریافتی" }, { value: "issued", label: "پرداختی" }]}
          />
        </FilterField>
        <FilterField label="وضعیت">
          <NativeSelect
            size="sm"
            name="status"
            ariaLabel="وضعیت چک"
            placeholder="همه"
            defaultValue={filterParams.status}
            options={Object.entries(STATUS_FA).map(([value, label]) => ({ value, label }))}
          />
        </FilterField>
        <FilterField label="حساب بانکی">
          <NativeSelect
            size="sm"
            name="account"
            ariaLabel="حساب بانکی"
            placeholder="همه حساب‌ها"
            defaultValue={filterParams.account}
            options={(accounts as any[]).map((a) => ({ value: String(a.id), label: a.bank_name ? `${a.name} — ${a.bank_name}` : String(a.name) }))}
          />
        </FilterField>
        <FilterField label="سررسید از">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="from" defaultValue={filterParams.from} />
        </FilterField>
        <FilterField label="سررسید تا">
          <input className="input num !py-1.5 !text-[13px]" type="date" dir="ltr" name="to" defaultValue={filterParams.to} />
        </FilterField>
        <FilterField label="جستجو">
          <input className="input !py-1.5 !text-[13px]" name="q" defaultValue={filterParams.q} placeholder="شماره چک یا مشتری" />
        </FilterField>
      </FilterForm>

      <ChecksClient
        checks={JSON.parse(JSON.stringify(checks))}
        accounts={JSON.parse(JSON.stringify(accounts))}
        summary={JSON.parse(JSON.stringify(summary))}
        statusFa={STATUS_FA}
      />

      <div className="mt-3">
        <Pagination base="/checks" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="چک" />
      </div>
    </div>
  );
}

async function loadFinancePage(cookieStore:Awaited<ReturnType<typeof cookies>>,sp:Record<string,string|undefined>){
 {const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get('repaid_branch')?.value),{database,schema}=await readyApplicationPostgres();return new PostgresFinancePages(database,schema).checks(token,state.scope?.branchId??null,sp);}

// فیلترها: نوع سند، وضعیت، حساب بانکی، بازهٔ سررسید و جستجو

}
