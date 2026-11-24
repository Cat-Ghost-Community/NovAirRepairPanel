import {requirePageAccess} from '@/lib/page-access';import {ServiceCreditClient} from './service-client';
import {cookies} from 'next/headers';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {requirePostgresIdentity} from '@/lib/db/pg-app-auth';
import {hasPerm} from '@/lib/perms-shared';
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{invoice_id?:string}>}){const session=await requirePageAccess('/finance');
 const app=(await readyApplicationPostgres()),identity=(await requirePostgresIdentity(app.database,app.schema,(await cookies()).get('repaid_session')?.value,'invoices.view'));
 const canManage=hasPerm(identity?.permissions??[],'finance.manage');
 const id=Number((await searchParams).invoice_id);return <ServiceCreditClient invoiceId={Number.isSafeInteger(id)&&id>0?id:0} canManage={canManage} canReverse={canManage&&['owner','admin'].includes(session.user.role)}/>;}
