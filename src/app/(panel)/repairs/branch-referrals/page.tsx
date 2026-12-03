import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/page-access';
import { readyApplicationPostgres } from '@/lib/db/pg-application';
import { PostgresBranchReferrals } from '@/lib/db/pg-branch-referrals';
import { postgresCookieBranch } from '@/lib/db/pg-branch';
import { loadPostgresIdentity } from '@/lib/db/pg-app-auth';
import { pgId } from '@/lib/db/pg-customer-finance';
import { HttpError } from '@/lib/http-error';
import { BranchReferralForms } from './referral-forms';

const route = '/repairs/branch-referrals';
const directions = {all:'همهٔ ارجاع‌ها',inbound:'دریافتی',outbound:'ارسالی'} as const;

export default async function BranchReferralPage({searchParams}: {
  searchParams: Promise<{direction?: string;page?: string;referral?: string;ticket?: string}>;
}) {
  await requirePageAccess(route);
  const params = await searchParams, cookieStore = await cookies();
  const {database,schema} = await readyApplicationPostgres();
  const token = cookieStore.get('repaid_session')?.value;
  const identity = await loadPostgresIdentity(database,schema,token);
  if (!token || !identity) redirect('/login');
  const branch = await postgresCookieBranch(database,schema,identity.session,cookieStore.get('repaid_branch')?.value);
  const direction = params.direction==='inbound'||params.direction==='outbound'?params.direction:'all';
  const page = Math.max(1,Math.min(10000,Number.parseInt(params.page??'',10)||1));
  let data;
  try {
    data = await new PostgresBranchReferrals(database,schema).list(token,branch,direction,page,params.referral?pgId(params.referral):null);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status===403) redirect('/repairs');
    return <p className="card card-pad" role="alert">{error.message} <Link href={route}>همهٔ ارجاع‌ها</Link></p>;
  }
  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">ارجاع بین شعب</h1>
        <Link href="/repairs/assignment" className="btn-secondary btn-sm">داشبورد ارجاع</Link>
      </header>
      <nav className="flex flex-wrap gap-2" aria-label="فیلتر ارجاع‌های بین شعب">
        {Object.entries(directions).filter(([key])=>key==='all'||data.branchId!=null).map(([key,label])=>(
          <Link className={direction===key&&!params.referral?'btn-primary btn-sm':'btn-secondary btn-sm'}
            aria-current={direction===key&&!params.referral?'page':undefined} href={`${route}?direction=${key}`} key={key}>{label}</Link>
        ))}
      </nav>
      <BranchReferralForms key={data.branchId??'all'} referrals={data.referrals} branches={data.branches} prefill={params.ticket?.slice(0,100)??''} />
      {!params.referral && (page>1||data.hasMore) && <nav className="flex flex-wrap gap-2" aria-label="صفحه‌بندی ارجاع‌ها">
        {page>1 && <Link className="btn-secondary btn-sm" href={`${route}?direction=${direction}&page=${page-1}`}>صفحهٔ قبل</Link>}
        {data.hasMore && <Link className="btn-secondary btn-sm" href={`${route}?direction=${direction}&page=${page+1}`}>صفحهٔ بعد</Link>}
      </nav>}
    </div>
  );
}
