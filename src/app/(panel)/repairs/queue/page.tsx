import {hasAccountRole} from '@/lib/auth-roles';
import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresShellState} from '@/lib/db/pg-shell';
import {hasPerm} from '@/lib/perms-shared';
import { requirePageAccess } from "@/lib/page-access";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { QueueClient } from "./queue-client";

export const dynamic = "force-dynamic";

/** کارتابل تعمیرکار — دستگاه‌های ارجاع‌شده به خودم */
export default async function QueuePage() {
  await requirePageAccess("/repairs/queue");
  const cookieStore = await cookies();
  const native=Boolean(postgresIntegration());
  const {session}=await(async()=>{
    {const state=await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get('repaid_branch')?.value);if(!state.session)redirect('/login');if(!hasPerm(state.permissions,'repairs.view'))redirect('/repairs');return {session:state.session,branch:state.scope?.branchId??null};}

  })();
  return (
    <div className="h-full">
      <QueueClient native={native} allowClaim={hasAccountRole(session.user,'technician')} userName={session.user.name.split(" ")[0]} />
    </div>
  );
}
