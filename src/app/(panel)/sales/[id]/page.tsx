import Link from "next/link";
import {notFound} from "next/navigation";
import {TableScroll} from "@/components/table-scroll";
import {requirePageContext} from "@/lib/page-access";
import {readyApplicationPostgres} from "@/lib/db/pg-application";
import {readPostgresSale} from "@/lib/db/pg-sales";
import {fmtDateTime,fmtMoney,toFaDigits} from "@/lib/format";
import {HttpError} from "@/lib/http-error";
import {hasPerm} from "@/lib/perms-shared";

export const dynamic="force-dynamic";
const statuses:Record<string,string>={completed:"تسویه‌شده",credit:"دارای مانده",pending:"در انتظار",cancelled:"لغوشده"};

export default async function SaleDocument({params}:{params:Promise<{id:string}>}){
  const {token,scope,currencyUnit,permissions}=await requirePageContext("/sales");
  const raw=(await params).id,id=Number(raw);
  if(!/^[1-9]\d*$/.test(raw)||!Number.isSafeInteger(id))notFound();
  const {database,schema}=await readyApplicationPostgres();
  const sale=await readPostgresSale(database,schema,token,scope?.branchId??null,id).catch(error=>{
    if(error instanceof HttpError&&[403,404].includes(error.status))notFound();
    throw error;
  });
  const totals=[
    {label:"جمع اقلام",amount:sale.subtotal},{label:"تخفیف",amount:sale.discount},
    {label:"مالیات",amount:sale.tax},{label:"جمع فروش",amount:sale.total},{label:"وصول‌شده",amount:sale.paid},
  ];
  return <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/sales" className="text-sm text-emerald-800 underline-offset-4 hover:underline dark:text-emerald-300">سوابق فروش صندوق</Link>
        <h1 className="mt-1 text-2xl font-black">فروش <bdi>{sale.number}</bdi></h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{sale.branchName} · {fmtDateTime(sale.createdAt)} · {sale.customerName||"مشتری گذری"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {hasPerm(permissions,"finance.view")&&<Link href={`/finance/accounting?section=events&event_source=sale&event_source_id=${id}`} className="btn-secondary min-h-11">رویداد حسابداری</Link>}
        {sale.invoice?<Link href={`/invoices/${sale.invoice.id}`} className="btn-primary min-h-11">فاکتور {sale.invoice.number}</Link>:
          sale.canCreateInvoice&&<Link href={`/invoices/new?type=sale&from_sale=${id}`} className="btn-primary min-h-11">صدور فاکتور رسمی</Link>}
      </div>
    </header>
    <section className="card p-4">
      <p className="mb-3 text-sm font-semibold">{statuses[sale.status]??sale.status}</p>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-5">{totals.map(row=><div key={row.label} className="min-w-0"><dt className="text-sm text-zinc-600 dark:text-zinc-300">{row.label}</dt><dd className="mt-1 font-bold wrap-anywhere">{fmtMoney(row.amount,currencyUnit)}</dd></div>)}</dl>
    </section>
    <section className="card overflow-hidden">
      <h2 className="px-4 py-3 font-bold">اقلام فروش</h2>
      <TableScroll label="اقلام فروش"><table className="w-full min-w-[460px]">
        <thead className="border-y border-zinc-200 dark:border-zinc-800"><tr>{["شرح","مقدار","نرخ","مبلغ"].map(label=><th key={label} scope="col" className="th">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">{sale.lines.map(row=><tr key={row.id}><th className="td" scope="row">{row.name}</th><td className="td">{toFaDigits(row.quantity)}</td><td className="td">{fmtMoney(row.unitPrice,currencyUnit)}</td><td className="td">{fmtMoney(row.total,currencyUnit)}</td></tr>)}</tbody>
      </table></TableScroll>
    </section>
  </div>;
}
