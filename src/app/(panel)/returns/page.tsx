import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/page-access';

import { ReturnsClient } from './returns-client';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {requirePostgresIdentity} from '@/lib/db/pg-app-auth';
import {hasPerm} from '@/lib/perms-shared';
export const dynamic='force-dynamic';
export default async function ReturnsPage({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
 await requirePageAccess('/returns');const store=await cookies(),app=(await readyApplicationPostgres()),identity=(await requirePostgresIdentity(app.database,app.schema,store.get('repaid_session')?.value,'invoices.view')),session=identity.session;if(!session)redirect('/login');const q=await searchParams,can=(permission:string)=>hasPerm(identity?.permissions??[],permission);
 return <ReturnsClient key={store.get('repaid_branch')?.value??'default'} initialInvoice={Number(q.invoice_id)||0} initialReturn={Number(q.return_id)||0}
 permissions={{edit:can('invoices.edit'),inventory:can('inventory.manage'),finance:can('finance.manage'),refund:can('payments.refund'),admin:['owner','admin'].includes(session.user.role)}}/>;
}
