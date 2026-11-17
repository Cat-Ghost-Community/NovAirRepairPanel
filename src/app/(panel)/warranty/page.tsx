import {customerDisplayName} from '@/lib/customer-identity';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";
import { getDb } from "@/lib/db/schema";
import { fmtDate, fmtMoney, toFaDigits } from "@/lib/format";
import { EmptyState } from "@/components/ui";
import { NewWarrantyButton, ClaimButton, WarrantyRecordActions } from "./warranty-actions";
import { Pagination } from "@/components/pagination";
import { countOf, resolvePaging } from "@/lib/pagination";
import { getSessionByToken, canUser } from "@/lib/auth";
import { activeBranch } from "@/lib/branch";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
type ClaimRow={id:number;version:number;status:string;deleted_at:string|null;deletion_reason:string|null;warranty_deleted_at:string|null;ticket_number:string|null;first_name:string|null;last_name:string|null;salutation:string|null;reason:string;resolution:string|null;cost:number;created_at:string};

const KIND_FA: Record<string, string> = { repair: "گارانتی تعمیر", part: "گارانتی قطعه", sale: "گارانتی فروش" };
const CLAIM_STATUS: Record<string, { label: string; badge: string }> = {
  open: { label: "باز", badge: "badge-amber" },
  investigating: { label: "در حال بررسی", badge: "badge-blue" },
  resolved: { label: "تأیید و انجام شد", badge: "badge-green" },
  rejected: { label: "رد شد", badge: "badge-red" },
};

export default async function WarrantyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/warranty");
  const cookieStore = await cookies();
  const session = getSessionByToken(cookieStore.get("repaid_session")?.value);
  if (!session) redirect("/login");
  if (!canUser(session, "warranty.view")) redirect("/");
  const sp = await searchParams;
  const archived=sp.archived==='1',canManage=canUser(session,'warranty.manage'),canCreate=canUser(session,'warranty.create');
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const scope = activeBranch(session, cookieStore.get("repaid_branch")?.value);
  // قفل شعبه: گارانتی از طریق پذیرش متصلش نسبت داده میشود (گارانتی بدون پذیرش متعلق به همهٔ شعب)
  const branchClause = scope.all || scope.branchId == null ? "" : " AND COALESCE(w.branch_id,(SELECT branch_id FROM repair_tickets WHERE id=w.ticket_id),(SELECT branch_id FROM invoices WHERE id=w.invoice_id),(SELECT branch_id FROM sales WHERE id=w.sale_id),(SELECT branch_id FROM customers WHERE id=w.customer_id),(SELECT MIN(a.branch_id) FROM customer_branch_access a WHERE a.customer_id=w.customer_id HAVING COUNT(*)=1)) = ?";
  const branchParams = scope.all || scope.branchId == null ? [] : [scope.branchId];

  let sql = `SELECT w.*, c.first_name, c.last_name, t.number ticket_number,
        (SELECT COUNT(*) FROM warranty_claims wc WHERE wc.warranty_id = w.id AND wc.deleted_at IS NULL) claim_count
       FROM warranties w
       LEFT JOIN customers c ON c.id = w.customer_id
       LEFT JOIN repair_tickets t ON t.id = w.ticket_id
       WHERE (w.deleted_at IS NOT NULL)=${archived?1:0}${branchClause}`;
  const params: any[] = [...branchParams];
  if (sp.status === "active") {sql += " AND w.status = 'active' AND w.end_date >= ? AND (w.start_date IS NULL OR w.start_date<=?)"; params.push(today,today); }
  if(sp.status==='cancelled')sql+=" AND w.status='cancelled'";
  if (sp.status === "expired") {sql += " AND w.end_date < ?"; params.push(today); }
  if (sp.q) {
    sql += " AND (COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') LIKE ? OR t.number LIKE ?)";
    const like = `%${sp.q}%`;
    params.push(like, like);
  }
  const total = countOf(db, sql, params);
  const { page, perPage, offset, totalPages } = resolvePaging(sp, total);
  sql += ` ORDER BY w.created_at DESC LIMIT ${perPage} OFFSET ${offset}`;
  const warranties = JSON.parse(JSON.stringify(db.prepare(sql).all(...params) as any[])) as any[];
  let claimSql=`SELECT wc.*,w.kind,w.deleted_at warranty_deleted_at,t.number ticket_number,c.first_name,c.last_name,c.salutation FROM warranty_claims wc JOIN warranties w ON w.id=wc.warranty_id LEFT JOIN repair_tickets t ON t.id=COALESCE(wc.ticket_id,w.ticket_id) LEFT JOIN customers c ON c.id=COALESCE(w.customer_id,t.customer_id) WHERE ${archived?'(wc.deleted_at IS NOT NULL OR w.deleted_at IS NOT NULL)':'wc.deleted_at IS NULL AND w.deleted_at IS NULL'}${branchClause}`;
  const claimParams:(string|number)[]=[...branchParams];
  if(sp.q){claimSql+=" AND (COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'') LIKE ? OR t.number LIKE ? OR wc.reason LIKE ?)";const like='%'+sp.q+'%';claimParams.push(like,like,like);}
  const claimTotal=countOf(db,claimSql,claimParams),claimPaging=resolvePaging({page:sp.claim_page,perPage:'50'},claimTotal);
  const claims=JSON.parse(JSON.stringify(db.prepare(claimSql+' ORDER BY wc.created_at DESC,wc.id DESC LIMIT ? OFFSET ?').all(...claimParams,claimPaging.perPage,claimPaging.offset))) as ClaimRow[];
  const claimHref=(target:number)=>{const query=new URLSearchParams();for(const [key,value] of Object.entries(sp))if(value)query.set(key,value);query.set('claim_page',String(target));return '/warranty?'+query.toString()+'#warranty-claims';};

  const active = Number((db.prepare(
    `SELECT COUNT(*) c FROM warranties w LEFT JOIN repair_tickets t ON t.id = w.ticket_id
     WHERE w.deleted_at IS NULL AND w.status = 'active' AND w.end_date >= ? AND (w.start_date IS NULL OR w.start_date<=?)${branchClause}`
  ).get(today,today,...branchParams) as any).c);
  const openClaims = Number((db.prepare(
    `SELECT COUNT(*) c FROM warranty_claims wc JOIN warranties w ON w.id = wc.warranty_id LEFT JOIN repair_tickets t ON t.id = w.ticket_id
     WHERE w.deleted_at IS NULL AND wc.deleted_at IS NULL AND wc.status IN ('open','investigating')${branchClause}`
  ).get(...branchParams) as any).c);

  const customers = (db.prepare("SELECT id, first_name, last_name FROM customers WHERE (? IS NULL OR id IN (SELECT customer_id FROM customer_branch_access WHERE branch_id=?)) ORDER BY first_name LIMIT 500").all(scope.branchId,scope.branchId) as any[]).map((c) => ({ id: c.id, first_name: c.first_name, last_name: c.last_name }));
  const tickets = (db.prepare(`SELECT id, number, customer_id FROM repair_tickets WHERE 1=1${scope.all || scope.branchId == null ? "" : " AND branch_id = ?"} ORDER BY id DESC LIMIT 300`).all(...branchParams) as any[]).map((t) => ({ id: t.id, number: t.number, customer_id: t.customer_id }));
  const activeWarranties = (db
    .prepare(
      `SELECT w.id, w.kind, w.end_date, t.number ticket_number, c.first_name, c.last_name
       FROM warranties w LEFT JOIN repair_tickets t ON t.id = w.ticket_id
       LEFT JOIN customers c ON c.id = w.customer_id
       WHERE w.deleted_at IS NULL AND w.status = 'active' AND w.end_date >= ? AND (w.start_date IS NULL OR w.start_date<=?)${branchClause} ORDER BY w.end_date`
    )
    .all(today,today,...branchParams) as any[])
    .map((w) => ({
      id: w.id, kind: w.kind, end_date: w.end_date,
      ticket_number: w.ticket_number ?? null,
      customer:customerDisplayName(w),
    }));

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-4">
      <div className="page-head page-head-flush">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="page-title">گارانتی</h1>
            <p className="page-sub">
              {toFaDigits(active)} گارانتی فعال · {toFaDigits(openClaims)} درخواست در انتظار رسیدگی
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canCreate&&!archived&&<><NewWarrantyButton customers={customers} tickets={tickets}/><ClaimButton warranties={activeWarranties}/></>}
            <Link className="btn-secondary btn-sm" href={archived?'/warranty':'/warranty?archived=1'}>{archived?'گارانتی‌های جاری':'حذف‌شده‌ها و بازیابی'}</Link>
          </div>
        </div>
      </div>

      <form className="card card-pad flex flex-wrap items-end gap-3" method="GET"><label className="min-w-0 flex-1"><span className="label">جستجوی گارانتی</span><input className="input" name="q" defaultValue={sp.q??''} placeholder="نام مشتری، شماره پذیرش یا دلیل درخواست"/></label><label><span className="label">وضعیت گارانتی</span><select className="input" name="status" defaultValue={sp.status??''}><option value="">همه</option><option value="active">فعال</option><option value="expired">منقضی</option><option value="cancelled">لغو پوشش</option></select></label>{archived&&<input type="hidden" name="archived" value="1"/>}<button className="btn-secondary">جستجو</button></form>
      {warranties.length === 0 ? (
        <div className="card"><EmptyState icon="shield" title={archived?'مورد حذف‌شده‌ای وجود ندارد':'گارانتی‌ای پیدا نشد'} body={archived?'سوابق حذف‌شده در این بخش قابل بررسی و بازیابی هستند.':'جستجو و وضعیت را تغییر دهید یا در صورت داشتن مجوز گارانتی تازه صادر کنید.'} /></div>
      ) : (
        <section className="card overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="th">تعمیر</th><th className="th">مشتری</th><th className="th">شرایط</th>
                <th className="th">معتبر تا</th><th className="th">درخواست‌ها</th><th className="th">وضعیت</th>{canManage&&<th className="th">عملیات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
              {warranties.map((w) => {
                const expired = w.end_date < today;
                return (
                  <tr key={w.id} className="row-hover">
                    <td className="td">{w.ticket_number ? <Link href={`/repairs/${w.ticket_id}`} className="font-mono text-[13px] text-brand-600 hover:underline">{w.ticket_number}</Link> : "—"}<p className="mt-1 text-xs text-zinc-500">{KIND_FA[w.kind]??w.kind}</p></td>
                    <td className="td">{w.customer_id ? <Link href={`/customers/${w.customer_id}`} className="hover:underline">{customerDisplayName(w)}</Link> : "—"}</td>
                    <td className="td text-zinc-500"><p className="whitespace-pre-wrap">{w.terms}</p>{w.covered&&<p className="mt-1 text-xs">تحت پوشش: {w.covered}</p>}{w.excluded&&<p className="mt-1 text-xs">خارج از پوشش: {w.excluded}</p>}{w.deletion_reason&&<p className="mt-1 text-xs">دلیل حذف: {w.deletion_reason}</p>}</td>
                    <td className="td whitespace-nowrap">{fmtDate(w.end_date)}</td>
                    <td className="td">{w.claim_count > 0 ? <span className="badge-amber">{toFaDigits(String(w.claim_count))}</span> : "۰"}</td>
                    <td className="td">{w.deleted_at?<span className="badge-gray">حذف‌شده</span>:w.status==='cancelled'?<span className="badge-red">لغو پوشش</span>:!w.end_date?<span className="badge-gray">تاریخ پوشش نامشخص</span>:w.start_date&&w.start_date>today?<span className="badge-gray">شروع‌نشده</span>:expired ? <span className="badge-gray">منقضی</span> : <span className="badge-green">فعال</span>}</td>
                    {canManage&&<td className="td"><WarrantyRecordActions record={w}/></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <Pagination base="/warranty" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="گارانتی" />
        </section>
      )}

      {claims.length > 0 && (
        <section id="warranty-claims" className="card">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800"><h2 className="section-title">درخواست‌های گارانتی · {toFaDigits(claimTotal)}</h2></div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/60">
            {claims.map((c) => {
              const st = CLAIM_STATUS[c.status] ?? { label: c.status, badge: "badge-gray" };
              return (
                <div key={c.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{c.reason}</div>
                    <div className="text-xs text-zinc-400">
                      {c.ticket_number ?? ""}{c.last_name ? ` · ${customerDisplayName(c)}` : ""} · {fmtDate(c.created_at)}
                    </div>
                    {c.resolution && <div className="text-[13px] text-emerald-700 dark:text-emerald-400 mt-1">نتیجه: {c.resolution}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {c.cost > 0 && <span className="text-xs text-red-500">{fmtMoney(c.cost)}</span>}
                    <span className={st.badge}>{st.label}</span>
                    {c.deleted_at&&<span className="badge-gray">حذف‌شده</span>}{canManage&&(c.warranty_deleted_at?<span className="text-xs text-zinc-500">ابتدا گارانتی را بازیابی کنید.</span>:<WarrantyRecordActions record={c} isClaim/>)}
                  </div>
                </div>
              );
            })}
          </div>
          <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 p-4 dark:border-zinc-800" aria-label="صفحه‌بندی درخواست‌های گارانتی"><span className="text-xs text-zinc-500">صفحه {toFaDigits(claimPaging.page)} از {toFaDigits(claimPaging.totalPages)} · {toFaDigits(claimTotal)} درخواست</span><div className="flex flex-wrap gap-2">{claimPaging.page>1&&<><Link className="btn-secondary btn-sm" href={claimHref(1)}>اولین</Link><Link className="btn-secondary btn-sm" href={claimHref(claimPaging.page-1)}>درخواست‌های قبلی</Link></>}{claimPaging.page<claimPaging.totalPages&&<><Link className="btn-secondary btn-sm" href={claimHref(claimPaging.page+1)}>درخواست‌های بعدی</Link><Link className="btn-secondary btn-sm" href={claimHref(claimPaging.totalPages)}>آخرین</Link></>}</div></nav>
        </section>
      )}
    </div>
  );
}
