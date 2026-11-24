import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresFinancePages} from '@/lib/db/pg-finance-pages';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import Link from 'next/link';
import {cookies} from 'next/headers';

import {requirePageAccess} from '@/lib/page-access';
import { BRANCH_COOKIE } from '@/lib/branch';
import {EmptyState} from '@/components/ui';
import {Pagination} from '@/components/pagination';

import {CustomerCreditClient} from './credit-client';
export const dynamic='force-dynamic';

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
 const session=await requirePageAccess('/finance'),cookieStore=await cookies(),q=await searchParams;
 const {customer,row,branches,search,rows,paging,total,initialBranch,canManage}=await loadCredit(session,cookieStore,q);
 if(customer){
  if(!row)return <div className="p-4 sm:p-6"><EmptyState title="سابقهٔ مالی مشتری در شعبهٔ مجاز یافت نشد" body="مشتری دیگری را از فهرست انتخاب کنید." action={<Link className="btn-secondary" href="/payments/credit">فهرست مشتریان</Link>}/></div>;
  return <CustomerCreditClient key={customer+':'+initialBranch} customer={{id:customer,name:`${row.first_name??''} ${row.last_name??''}`.trim()}} branches={branches} initialBranch={initialBranch} canManage={canManage}/>;
 }

 return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6"><div><h1 className="page-title">اعتبار مشتریان</h1><p className="page-sub">تخصیص موجودی قطعی، برگشت تخصیص و استرداد مستند؛ بدون دریافت وجه دوباره.</p></div><form className="card card-pad flex flex-wrap gap-2"><label className="min-w-0 flex-1"><span className="sr-only">جستجوی مشتری</span><input className="input" name="q" defaultValue={search} placeholder="نام یا موبایل مشتری…"/></label><button className="btn-primary">جستجو</button></form>
 <div className="card">{rows.length?<ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{rows.map(row=><li key={Number(row.id)}><Link className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 dark:hover:bg-zinc-800" href={'/payments/credit?customer_id='+row.id}><span>{String(row.first_name)} {String(row.last_name??'')}</span><span className="text-sm text-brand-600">مدیریت اعتبار</span></Link></li>)}</ul>:<EmptyState title="مشتری دارای سابقهٔ مالی یافت نشد" body="عبارت جستجو یا شعبهٔ انتخابی را بررسی کنید."/>}<Pagination base="/payments/credit" sp={q} {...paging} total={total} unit="مشتری"/></div></div>;
}

async function loadCredit(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,q:Record<string,string|undefined>){
 {const app=await readyApplicationPostgres(),branch=await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value);return new PostgresFinancePages(app.database,app.schema).credit(cookieStore.get('repaid_session')?.value,branch,q);}

}
