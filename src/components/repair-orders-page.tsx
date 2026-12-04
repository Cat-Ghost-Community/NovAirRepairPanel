import { hasPerm } from '@/lib/perms-shared';
import { type RepairOrder } from '@/lib/repair-orders';
import {OrderFilters} from '@/components/repair-order-filters';

import {customerDisplayName} from '@/lib/customer-identity';
import {currentDeviceCatalog} from '@/lib/current-device-catalog';
import {deviceTypeLabel} from '@/lib/device-catalog';
import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {listPostgresRepairs} from '@/lib/db/pg-repair-read';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";
import { cookies } from "next/headers";

import { BRANCH_COOKIE } from "@/lib/branch";
import { StatusBadge, PriorityBadge, EmptyState } from "@/components/ui";
import { Icon } from "@/components/icon";
import { fmtDate, faNum } from "@/lib/format";
import { statusFa } from "@/lib/repair";
import { sourceFa } from "@/lib/status-fa";
import { Pagination } from "@/components/pagination";

/** نشان «روش دریافت» — حضوری یا ارسال‌شده */
function sourceMeta(value?: string | null): { label: string; icon: string | null; cls: string } {
  const label = sourceFa(value);
  if (label === "ارسال شده") return { label, icon: "truck", cls: "badge-blue" };
  if (label === "حضوری") return { label, icon: "store", cls: "badge-gray" };
  if (label === "از نوبت") return { label, icon: "calendar", cls: "badge-gray" };
  return { label: label || "—", icon: null, cls: "badge-gray" };
}

export async function RepairOrdersPage({ searchParams, completed=false }: { searchParams: Promise<Record<string, string | undefined>>; completed?:boolean }) {
  const base=completed?"/repairs/completed":"/repairs";
  const session=await requirePageAccess(base);
  const deviceCatalog=await currentDeviceCatalog();
  const cookieStore = await cookies();
  const sp = await searchParams;
  const qc = !completed && sp.view === "qc";
  const {tickets:rawTickets,statuses,total,page,perPage,totalPages,invalidDates,permissions}=await(async()=>{
   {
    const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get(BRANCH_COOKIE)?.value),{database,schema}=await readyApplicationPostgres();
    return {...await listPostgresRepairs(database,schema,token,state.scope?.branchId??null,{page:Number(sp.page??1),perPage:Number(sp.perPage??50),q:sp.q,status:qc?"Quality Control":sp.status,qcPending:qc,mine:sp.mine==='1',delayed:sp.delayed==='1',completed,from:sp.from,to:sp.to}),permissions:state.permissions};
   }

  })();
  const tickets=rawTickets as RepairOrder[];
  const savedViews = [
    { label: "همهٔ جاری", href: "/repairs", active: !sp.status && sp.delayed !== "1" && sp.mine !== "1" },
    { label: "در انتظار تأیید", href: "/repairs?status=Waiting+for+Customer+Approval", active: sp.status === "Waiting for Customer Approval" },
    { label: "انتظار قطعه", href: "/repairs?status=Waiting+for+Parts", active: sp.status === "Waiting for Parts" },
    { label: "آماده تحویل", href: "/repairs?status=Ready+for+Pickup", active: sp.status === "Ready for Pickup" },
    { label: "معوق", href: "/repairs?delayed=1", active: sp.delayed === "1" },
    { label: "پذیرش‌های من", href: "/repairs?mine=1", active: sp.mine === "1" },
  ];

return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="page-head">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="page-title">{completed?"سفارش‌های تکمیل‌شده":qc?"کنترل کیفیت پذیرش‌ها":"پذیرش‌ها"}</h1>
            <p className="page-sub">
              {faNum(total)} {completed?"سفارش تحویل‌شده":"پذیرش"}
              {!completed&&sp.status ? ` · ${statusFa(sp.status)}` : ""}
            </p>
          </div>
          {!completed&&!postgresIntegration()&&hasPerm(permissions,"repairs.create")&&<Link href="/repairs/new" className="btn-primary">+ پذیرش جدید</Link>}
        </div>

        <nav className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5" aria-label="فهرست سفارش‌ها">
          <Link href={completed?"/repairs":"/repairs/completed"} className="filter-chip filter-chip-idle">{completed?"پذیرش‌های جاری":"سفارش‌های تکمیل‌شده"}</Link>
          {!completed&&<Link href="/repairs?view=qc" aria-current={qc?"page":undefined} className={`filter-chip ${qc?"filter-chip-active":"filter-chip-idle"}`}>کنترل کیفیت</Link>}
          {!completed&&savedViews.map((v) => (
            <Link key={v.label} href={v.href} className={`filter-chip ${v.active&&!qc ? "filter-chip-active" : "filter-chip-idle"}`}>
              {v.label}
            </Link>
          ))}
          <span className="flex-1" />
          {!completed&&<Link href="/repairs/board" className="filter-chip filter-chip-idle">نمای تابلو</Link>}
        </nav>
        {completed&&<p className="mt-3 text-sm text-zinc-500">سفارش‌ها پس از تحویل به مشتری به‌صورت خودکار اینجا نمایش داده می‌شوند. سوابق، رسیدها و پروندهٔ اصلی حفظ می‌شوند.</p>}
        <OrderFilters key={JSON.stringify(sp)} completed={completed} base={base} sp={sp} statuses={statuses.map(status=>({name:String(status.name)}))}/>
      </div>

      {invalidDates&&<p role="alert" className="mb-4 text-sm text-red-600">بازهٔ تاریخ معتبر نیست؛ فیلترهای تاریخ را اصلاح کنید.</p>}
      {tickets.length === 0 ? (
        <div className="card">
          <EmptyState
            icon=""
            title={qc?"پذیرشی در صف کنترل کیفیت پیدا نشد":completed?"سفارش تحویل‌شده‌ای پیدا نشد":"پذیرشی پیدا نشد"}
            body={qc?"پذیرش‌ها پس از انتقال به مرحلهٔ کنترل کیفیت در اینجا دیده می‌شوند.":completed?"فیلترها را تغییر دهید. سفارش‌های آمادهٔ تحویل تا زمان تحویل به مشتری در فهرست جاری می‌مانند.":"نمایه دیگری انتخاب کنید یا اولین پذیرش را ثبت کنید."}

          />
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="card hidden overflow-hidden md:block">
            <div className="table-scroll" tabIndex={0} role="region" aria-label="جدول پذیرش‌ها">
            <table className="w-full">
              <thead className="border-b border-zinc-200 dark:border-zinc-800">
                <tr>
                  <th className="th">شماره</th>
                  <th className="th">مشتری</th>
                  <th className="th">شمارهٔ همراه</th>
                  <th className="th">دستگاه</th>
                  <th className="th">ایراد اعلام‌شده</th>
                  <th className="th">روش دریافت</th>
                  <th className="th">وضعیت</th>
                  <th className="th">{completed?"شعبه":"اولویت"}</th>
                  <th className="th">تعمیرکار</th>
                  <th className="th">{completed?"تحویل":"تاریخ ثبت"}</th>
                  <th className="th">{completed?"تحویل‌دهنده":"موعد"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
                {tickets.map((t) => {
                  const overdue = t.estimated_completion && t.estimated_completion < new Date().toISOString().slice(0, 19).replace("T", " ") && !["Delivered", "Cancelled", "Unrepairable", "No Fault Found"].includes(t.status_name);
                  const sm = sourceMeta(t.source);
                  return (
                    <tr key={t.id} className="row-hover">
                      <td className="td">
                        <Link href={`/repairs/${t.id}${qc?"?tab=qc":""}`} className="font-mono text-[13px] font-semibold text-brand-600 hover:underline">{t.number}</Link>
                        {completed&&!postgresIntegration()&&<div><Link href={`/repairs/${t.id}/receipt`} className="text-xs text-brand-600 hover:underline">رسید پذیرش</Link></div>}
                        {t.group_receipt_id && (
                          (<span className="text-xs text-zinc-400" title="چاپ قبض گروهی در انتظار یکپارچه‌سازی است.">قبض گروهی</span>)
                        )}
                      </td>
                      <td className="td whitespace-nowrap">{customerDisplayName(t)}</td>
                      <td className="td whitespace-nowrap"><MobileNumber mobile={t.mobile}/></td>
                      <td className="td"><div className="min-w-24 max-w-56 wrap-anywhere">{[t.brand,t.model].filter(Boolean).join(" ")||"دستگاه"}<div className="text-xs text-zinc-400">{deviceTypeLabel(deviceCatalog,t.type)}{completed&&(t.serial||t.imei)&&<span dir="ltr" className="block font-mono">{t.serial||t.imei}</span>}</div></div></td>
                      <td className="td"><p className="min-w-28 max-w-56 wrap-anywhere text-xs text-zinc-500">{t.problem||"—"}</p></td>
                      <td className="td whitespace-nowrap">
                        <span className={`${sm.cls} inline-flex items-center gap-1`}>{sm.icon && <Icon name={sm.icon} size={13} className="opacity-70" />}{sm.label}</span>
                      </td>
                      <td className="td"><StatusBadge name={t.status_name} color={t.status_color} /></td>
                      <td className="td">{completed?t.branch_name:<PriorityBadge p={t.priority} />}</td>
                      <td className="td">
                        {t.tech_name ? <span className="block min-w-20 max-w-44 wrap-anywhere">{t.tech_name}</span> : <span className="text-zinc-400">—</span>}
                      </td>
                      <td className="td whitespace-nowrap text-zinc-500 text-[13px]">{completed?(t.delivered_at?fmtDate(t.delivered_at):"زمان تحویل ثبت نشده"):fmtDate(t.created_at)}</td>
                      <td className="td whitespace-nowrap">
                        {completed?(t.delivered_by_name??"ثبت نشده"):t.estimated_completion ? <span className={overdue ? "text-red-600 font-medium" : ""}>{fmtDate(t.estimated_completion)}</span> : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            <Pagination base={base} sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="پذیرش" />
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 md:hidden">
            {tickets.map((t) => {
              const sm = sourceMeta(t.source);
              return (
              <Link key={t.id} href={`/repairs/${t.id}${qc?"?tab=qc":""}`} className="card card-pad block">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[13px] font-semibold text-brand-600">{t.number}</span>
                  <StatusBadge name={t.status_name} color={t.status_color} />
                </div>
                <dl className="mt-2 grid [grid-template-columns:minmax(0,1fr)_minmax(min(50%,8.5rem),1fr)] gap-3 text-xs">
                  <div className="min-w-0"><dt className="text-zinc-500">مشتری</dt><dd className="mt-0.5 wrap-anywhere font-medium">{customerDisplayName(t)}</dd></div>
                  <div className="min-w-0"><dt className="text-zinc-500">شمارهٔ همراه</dt><dd className="mt-0.5 overflow-x-auto"><MobileNumber mobile={t.mobile}/></dd></div>
                  <div className="min-w-0"><dt className="text-zinc-500">دستگاه</dt><dd className="mt-0.5 wrap-anywhere font-medium">{[t.brand,t.model].filter(Boolean).join(" ")||"—"}</dd></div>
                  <div className="min-w-0"><dt className="text-zinc-500">ایراد اعلام‌شده</dt><dd className="mt-0.5 wrap-anywhere">{t.problem||"—"}</dd></div>
                </dl>
                <div className="mt-2 text-xs text-zinc-500">{completed?(t.delivered_at?fmtDate(t.delivered_at):"زمان تحویل ثبت نشده"):<><span>تاریخ ثبت </span><bdi>{fmtDate(t.created_at)}</bdi></>}</div>
                {completed&&<p className="mt-1 text-xs text-zinc-500">تحویل‌دهنده: {t.delivered_by_name??"ثبت نشده"}{(t.serial||t.imei)&&<span dir="ltr" className="ms-2 inline-block break-all font-mono">{t.serial||t.imei}</span>}</p>}
                <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                  {completed?<span className="chip">{t.branch_name}</span>:<PriorityBadge p={t.priority} />}
                  <span className="chip inline-flex items-center gap-1">{sm.icon && <Icon name={sm.icon} size={12} className="opacity-70" />}{sm.label}</span>
                  {t.tech_name && <span className="min-w-0 wrap-anywhere text-xs text-zinc-500">{t.tech_name}</span>}
                </div>
              </Link>
              );
            })}
            <div className="card overflow-hidden">
              <Pagination base={base} sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="پذیرش" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MobileNumber({mobile}:{mobile?:string|null}) {
  return <bdi dir="ltr" className="inline-block whitespace-nowrap text-xs tabular-nums text-zinc-500">{mobile?.trim()||"—"}</bdi>;
}
