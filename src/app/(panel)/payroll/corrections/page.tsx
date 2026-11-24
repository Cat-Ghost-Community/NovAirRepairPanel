import {postgresCookieBranch} from '@/lib/db/pg-branch';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresCommissionCorrections} from '@/lib/db/pg-commission-corrections';
import {payrollManagerAllowed} from '@/lib/payroll-permissions-shared';
import {hasPerm} from '@/lib/perms-shared';

import {cookies} from 'next/headers';import {notFound} from 'next/navigation';
import {requirePageAccess} from '@/lib/page-access';
import {CommissionCorrectionClient} from './correction-client';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{run_id?:string}>}){
 const session=await requirePageAccess('/payroll');return nativeCorrections(session,(await searchParams).run_id);

}

async function nativeCorrections(session:Awaited<ReturnType<typeof requirePageAccess>>,input:string|undefined){const id=Number(input);if(!Number.isSafeInteger(id)||id<1)notFound();const store=await cookies(),app=await readyApplicationPostgres(),branch=await postgresCookieBranch(app.database,app.schema,session,store.get('repaid_branch')?.value),view=await new PostgresCommissionCorrections(app.database,app.schema).list(store.get('repaid_session')?.value,branch,id),canReview=hasPerm(view.permissions,'finance.manage')&&hasPerm(view.permissions,'team.manage');return <CommissionCorrectionClient key={id+':'+branch} runId={id} name={view.employeeName} canManage={payrollManagerAllowed(view.permissions)} canReview={canReview} canRecover={canReview&&hasPerm(view.permissions,'payments.create')}/>;}
