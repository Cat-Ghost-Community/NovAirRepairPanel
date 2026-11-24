import { requirePageAccess } from "@/lib/page-access";

import { PosClient } from "./pos-client";

import { cookies } from "next/headers";

import { BRANCH_COOKIE } from "@/lib/branch";

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import {readPostgresPosCatalog} from '@/lib/db/pg-sales';
import {EmptyState} from '@/components/ui';

export const dynamic = "force-dynamic";

export default async function PosPage() {
  const access=await requirePageAccess("/pos");
  const cookieStore = await cookies();
  {
    const {database,schema}=await readyApplicationPostgres(),branch=await postgresCookieBranch(database,schema,access,cookieStore.get(BRANCH_COOKIE)?.value);
    if(branch==null)return <div className="p-4 sm:p-6"><EmptyState title="شعبهٔ صندوق را انتخاب کنید" body="از انتخاب‌گر شعبه در بالای پنل، شعبهٔ فروش را انتخاب کنید."/></div>;
    const catalog=await readPostgresPosCatalog(database,schema,cookieStore.get('repaid_session')?.value,branch);
    return <div className="h-full overflow-y-auto"><PosClient key={branch} {...catalog} nativeCatalog/></div>;
  }

}
