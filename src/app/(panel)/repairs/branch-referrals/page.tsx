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
import { branchReferralViews, type BranchReferralView } from '@/lib/branch-referral';
import { BranchReferralForms } from './referral-forms';

const route = '/repairs/branch-referrals';
const directions = {all:'همهٔ ارجاع‌ها',inbound:'دریافتی',outbound:'ارسالی'} as const;

export default async function BranchReferralPage({searchParams}: {
  searchParams: Promise<Record<string,string|string[]|undefined>>;
}) {
  await requirePageAccess(route);
  const [values,cookieStore] = await Promise.all([searchParams,cookies()]);
  const params:Record<string,string|undefined> = Object.fromEntries(
    Object.entries(values).filter((entry):entry is [string,string]=>typeof entry[1]==='string')
  );
  const {database,schema} = await readyApplicationPostgres();
  const token = cookieStore.get('repaid_session')?.value;
  const identity = await loadPostgresIdentity(database,schema,token);
  if (!token || !identity) redirect('/login');
  const branch = await postgresCookieBranch(database,schema,identity.session,cookieStore.get('repaid_branch')?.value);
  const direction = params.direction==='inbound'||params.direction==='outbound'?params.direction:'all';
  const view = params.view&&Object.hasOwn(branchReferralViews,params.view)?params.view as BranchReferralView:'all';
  const search = (params.q??'').trim().slice(0,100);
  const page = Math.max(1,Math.min(10000,Number.parseInt(params.page??'',10)||1));
  let data;
  try {
    data = await new PostgresBranchReferrals(database,schema).list(token,branch,direction,page,params.referral?pgId(params.referral):null,{view,search});
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status===403) redirect('/repairs');
    return <p className="card card-pad" role="alert">{error.message} <Link href={route}>همهٔ ارجاع‌ها</Link></p>;
  }
  const filtered = (options:{direction?:string;view?:string;page?:number}={}) => {
    const query=new URLSearchParams({direction:options.direction??direction,view:options.view??view});
    if(search)query.set('q',search);
    if(options.page)query.set('page',String(options.page));
    return route+'?'+query.toString();
  };
  const initialSource=data.branchId==null?data.branches.find(branch=>String(branch.id)===params.source)?.id:undefined;
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 py-4 sm:px-5 sm:py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">ارجاع بین شعب</h1>
          <p className="page-sub wrap-anywhere">{data.sourceBranch?.name??'همهٔ شعب در دسترس'}</p>
        </div>
        <Link href={params.referral?filtered():'/repairs'} className="btn-secondary btn-sm">{params.referral?'بازگشت به فهرست ارجاع‌ها':'فهرست پذیرش‌ها'}</Link>
      </header>
      {!params.referral&&(
        <section className="card card-pad space-y-3">
          <nav className="flex flex-wrap gap-2" aria-label="وضعیت ارجاع">
            {Object.entries(branchReferralViews).map(([key,label])=>(
              <Link className={view===key?'btn-primary btn-sm':'btn-secondary btn-sm'}
                aria-current={view===key?'page':undefined} href={filtered({view:key})} key={key}>{label}</Link>
            ))}
          </nav>
          <form action={route} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="view" value={view}/>
            {data.branchId!=null&&<label className="min-w-0 flex-auto sm:flex-none">
              <span className="label">جهت ارجاع</span>
              <select key={direction} name="direction" className="input" defaultValue={direction}>
                {Object.entries(directions).map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select>
            </label>}
            <label className="min-w-0 basis-full sm:flex-1">
              <span className="label">شمارهٔ پذیرش، نام شعبه یا دستگاه</span>
              <input key={search} name="q" className="input" maxLength={100} defaultValue={search}/>
            </label>
            <button className="btn-secondary">جستجو</button>
            {(search||direction!=='all')&&<Link className="btn-ghost" href={`${route}?view=${view}`}>پاک کردن فیلتر</Link>}
          </form>
        </section>
      )}
      <BranchReferralForms key={`${data.branchId??'all'}:${params.referral??''}:${params.ticket??''}:${initialSource??''}`}
        referrals={data.referrals} branches={data.branches} sourceBranch={data.sourceBranch} initialSource={initialSource}
        prefill={params.ticket?.slice(0,100)??''} focus={Boolean(params.referral)} listHref={filtered()} />
      {!params.referral && (page>1||data.hasMore) && <nav className="flex flex-wrap gap-2" aria-label="صفحه‌بندی ارجاع‌ها">
        {page>1 && <Link className="btn-secondary btn-sm" href={filtered({page:page-1})}>صفحهٔ قبل</Link>}
        {data.hasMore && <Link className="btn-secondary btn-sm" href={filtered({page:page+1})}>صفحهٔ بعد</Link>}
      </nav>}
    </div>
  );
}
