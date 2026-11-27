import Link from "next/link";
import {notFound} from "next/navigation";
import {TableScroll} from "@/components/table-scroll";
import {EmptyState} from "@/components/ui";
import {requirePageContext} from "@/lib/page-access";
import {readyApplicationPostgres} from "@/lib/db/pg-application";
import {listPostgresSales} from "@/lib/db/pg-sales";
import {fmtDateTime,fmtMoney,toFaDigits} from "@/lib/format";
import {hasPerm} from "@/lib/perms-shared";
import {HttpError} from "@/lib/http-error";

export const dynamic="force-dynamic";

export default async function SalesHistory({searchParams}:{searchParams:Promise<{page?:string|string[];q?:string|string[]}>}){
  const {token,permissions,scope,currencyUnit}=await requirePageContext("/sales");
  const {page:raw,q}=await searchParams;
  if(raw!==undefined&&(typeof raw!=="string"||!/^\d{1,6}$/.test(raw)||Number(raw)<1||Number(raw)>100000))notFound();
  if(q!==undefined&&(typeof q!=="string"||q.length>200||q.includes("\0")))notFound();
  const search=q?.trim()??"";
  const {database,schema}=await readyApplicationPostgres();
  const {sales,page,hasMore}=await listPostgresSales(database,schema,token,scope?.branchId??null,Number(raw??1),search).catch(error=>{
    if(error instanceof HttpError&&error.status===403)notFound();
    throw error;
  });
  const pageHref=(index:number)=>`/sales?${new URLSearchParams({page:String(index),...(search?{q:search}:{})})}`;
  return <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-black">سوابق فروش صندوق</h1>
      <div className="flex flex-wrap gap-2">
        {hasPerm(permissions,"finance.view")&&<Link className="btn-secondary min-h-11" href="/finance">مرکز مالی</Link>}
        <Link className="btn-primary min-h-11" href="/pos">صندوق فروش</Link>
      </div>
    </header>
    <form action="/sales" className="card flex flex-wrap items-end gap-2 p-3">
      <div className="min-w-0 flex-1 basis-52"><label htmlFor="sale-search" className="label">شمارهٔ فروش یا نام مشتری</label>
        <input id="sale-search" name="q" type="search" defaultValue={search} maxLength={200} className="input min-h-11"/>
      </div>
      <button className="btn-secondary min-h-11">جست‌وجو</button>
      {search&&<Link href="/sales" className="btn-ghost min-h-11">پاک‌کردن</Link>}
    </form>
    <section className="card overflow-hidden">
      {sales.length?<TableScroll label="اسناد فروش"><table className="w-full min-w-[570px]">
        <thead className="border-b border-zinc-200 dark:border-zinc-800"><tr>{["شمارهٔ فروش","تاریخ","مشتری","تعداد ردیف","جمع فروش"].map(label=><th key={label} scope="col" className="th">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">{sales.map(row=><tr key={String(row.id)} className="row-hover">
          <th scope="row" className="td"><Link href={`/sales/${row.id}`} className="inline-flex min-h-11 items-center text-emerald-800 hover:underline dark:text-emerald-300"><bdi>{String(row.number??row.id)}</bdi></Link></th>
          <td className="td">{fmtDateTime(String(row.created_at??""))}</td>
          <td className="td">{String(row.company||[row.first_name,row.last_name].filter(Boolean).join(" ")||"مشتری گذری")}</td>
          <td className="td">{toFaDigits(String(row.item_count))}</td><td className="td font-semibold">{fmtMoney(String(row.total??0),currencyUnit)}</td>
        </tr>)}</tbody>
      </table></TableScroll>:<EmptyState title={search?"فروشی با این جست‌وجو یافت نشد":"فروشی در این صفحه نیست"} body="سوابق صندوق در محدودهٔ شعبهٔ فعال نمایش داده می‌شود."/>}
    </section>
    {(page>1||hasMore)&&<nav aria-label="صفحه‌بندی فروش" className="flex flex-wrap items-center gap-2">
      {page>1&&<Link href={pageHref(page-1)} className="btn-secondary min-h-11">صفحهٔ قبلی</Link>}
      {hasMore&&page<100000&&<Link href={pageHref(page+1)} className="btn-secondary min-h-11">صفحهٔ بعدی</Link>}
    </nav>}
  </div>;
}
