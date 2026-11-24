import { requirePageAccess } from "@/lib/page-access";

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {requirePostgresIdentity} from '@/lib/db/pg-app-auth';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import {BRANCH_COOKIE} from '@/lib/branch';
import { cookies } from "next/headers";

import IranReportsClient from "./iran-client";

export const dynamic = "force-dynamic";

export default async function IranReportsPage() {
  const session=await requirePageAccess("/reports/iran");
  const cookieStore = await cookies();
  {
    const app=await readyApplicationPostgres();await requirePostgresIdentity(app.database,app.schema,cookieStore.get('repaid_session')?.value,'finance.view',await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value));
  }
  return <IranReportsClient />;
}
