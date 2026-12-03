import Link from 'next/link';
import {notFound, redirect} from 'next/navigation';
import {Pagination} from '@/components/pagination';
import {EmptyState} from '@/components/ui';
import {SignatureView} from '@/components/signature-pad';
import {fmtDate, fmtDateTime, toFaDigits} from '@/lib/format';
import {HttpError} from '@/lib/http-error';
import {requirePageContext} from '@/lib/page-access';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresDailyReports} from '@/lib/db/pg-daily-reports';
import {ReportHistory} from '../daily-report/report-history';

export const dynamic = 'force-dynamic';
const base = '/staff-reports';

export default async function StaffReportsPage({searchParams}: {searchParams: Promise<Record<string, string | undefined>>}) {
  const [{token, scope}, query, {database, schema}] = await Promise.all([
    requirePageContext(base), searchParams, readyApplicationPostgres(),
  ]);
  const result = await new PostgresDailyReports(database, schema).reviews(token, scope.branchId, query).catch((error: unknown) => {
    if (error instanceof HttpError) {
      if (error.status === 401) redirect('/login');
      if (error.status === 403 || error.status === 404) notFound();
      if (error.status === 400) return {error: error.message};
    }
    throw error;
  });
  const filters = new URLSearchParams(Object.entries({q:query.q, from:query.from, to:query.to, page:query.page}).flatMap(([key, value]) => value ? [[key, value]] : []));
  const reportLink = (id: number) => {
    const params = new URLSearchParams(filters);
    params.set('report', String(id));
    return `${base}?${params}#report-detail`;
  };

  return <div className="space-y-4 p-4 sm:p-6">
    <header className="page-head"><h1 className="page-title">گزارش‌های کارکنان</h1><p className="page-sub">گزارش‌های ثبت‌شده، زمان کار و پرونده‌های هر کارمند را در محدودهٔ شعبهٔ مجاز بررسی کنید.</p></header>
    <form action={base} className="card card-pad grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
      <label className="min-w-0"><span className="label">نام کارمند یا شعبه</span><input className="input" name="q" maxLength={100} defaultValue={query.q}/></label>
      <label className="min-w-0"><span className="label">از تاریخ</span><input className="input" name="from" type="date" dir="ltr" defaultValue={query.from}/></label>
      <label className="min-w-0"><span className="label">تا تاریخ</span><input className="input" name="to" type="date" dir="ltr" defaultValue={query.to}/></label>
      <button className="btn-primary" type="submit">اعمال فیلتر</button>
    </form>
    {'error' in result ? <p className="card card-pad text-red-600" role="alert">{result.error}</p> : <>
      {result.selected && <section id="report-detail" className="card card-pad scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><h2 className="wrap-anywhere font-semibold">{result.selected.employee} · {fmtDate(result.selected.report.report_date)}</h2><p className="text-sm text-zinc-500">{result.selected.branch ?? 'شعبه ثبت نشده'} · {toFaDigits(result.selected.report.worked_minutes)} دقیقه · {toFaDigits(result.selected.report.ticket_count)} پرونده</p></div>
          <Link className="btn-secondary btn-sm" href={`${base}?${filters}`}>بستن گزارش</Link>
        </div>
        {([['خلاصه','summary'],['دستاوردها','achievements'],['موانع','blockers'],['برنامهٔ فردا','tomorrow']] as const).map(([label,key]) => result.selected?.report[key] && <div key={key}>
          <h3 className="text-sm font-medium">{label}</h3><p className="whitespace-pre-wrap wrap-anywhere text-sm text-zinc-600 dark:text-zinc-300">{result.selected.report[key]}</p>
        </div>)}
        {result.selected.report.tickets.length > 0 && <div>
          <h3 className="mb-1 text-sm font-medium">پرونده‌های ثبت‌شده در گزارش</h3>
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">{result.selected.report.tickets.map((ticket,index) => <li key={`${ticket.number}-${index}`} className="flex flex-wrap gap-x-3 gap-y-1 py-2 text-sm">
            <bdi>{ticket.number}</bdi><span className="wrap-anywhere">{ticket.device}</span><span className="text-zinc-500">{ticket.status}</span>
          </li>)}</ul>
        </div>}
        {result.selected.report.submitted_at && <p className="text-xs text-zinc-500">زمان ثبت نهایی {fmtDateTime(result.selected.report.submitted_at)}</p>}
        {result.selected.report.signature_data && <SignatureView dataUrl={result.selected.report.signature_data} alt="امضای کارمند" signedAt={result.selected.report.submitted_at ?? undefined}/>}
        <ReportHistory key={result.selected.report.id} report={result.selected.report}/>
      </section>}
      {result.rows.length === 0 ? <div className="card"><EmptyState icon="clipboard" title="گزارش ثبت‌شده‌ای پیدا نشد" body="فیلترها را تغییر دهید تا گزارش‌های دوره یا کارمند دیگری را ببینید."/></div> : <>
        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full text-sm"><thead><tr>{['کارمند','شعبه','تاریخ گزارش','زمان کار','پرونده‌ها','گزارش'].map(label => <th scope="col" className="th" key={label}>{label}</th>)}</tr></thead>
            <tbody>{result.rows.map(row => <tr key={row.id} className="row-hover">
              <td className="td wrap-anywhere">{row.employee}</td><td className="td wrap-anywhere">{row.branch ?? '—'}</td><td className="td whitespace-nowrap">{fmtDate(row.date)}</td><td className="td whitespace-nowrap">{toFaDigits(row.minutes)} دقیقه</td><td className="td">{toFaDigits(row.tickets)}</td><td className="td"><Link className="text-brand-600 hover:underline" href={reportLink(row.id)}>مشاهدهٔ گزارش</Link></td>
            </tr>)}</tbody>
          </table>
        </div>
        <ul className="space-y-2 md:hidden">{result.rows.map(row => <li key={row.id} className="card card-pad">
          <Link href={reportLink(row.id)} className="block space-y-1 wrap-anywhere"><span className="block font-medium text-brand-600">{row.employee}</span><span className="block text-sm text-zinc-500">{row.branch ?? '—'} · {fmtDate(row.date)}</span><span className="block text-sm">{toFaDigits(row.minutes)} دقیقه · {toFaDigits(row.tickets)} پرونده</span></Link>
        </li>)}</ul>
        <Pagination base={base} sp={{q:query.q,from:query.from,to:query.to}} {...result.paging} defaultPerPage={20} showSizePicker={false} unit="گزارش"/>
      </>}
    </>}
  </div>;
}
