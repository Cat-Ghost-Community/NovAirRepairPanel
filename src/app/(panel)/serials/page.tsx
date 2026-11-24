import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresSerials} from '@/lib/db/pg-serials';
import { requirePageAccess } from "@/lib/page-access";

import { toFaDigits } from "@/lib/format";
import { SerialsClient } from "./serials-client";

import { cookies } from "next/headers";
import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

const STATUS_FA: Record<string, string> = { in_stock: "در انبار", sold: "فروخته‌شده", in_repair: "در تعمیر", returned: "مرجوعی" };

export default async function SerialsPage() {
  const session=await requirePageAccess('/serials'),cookieStore=await cookies();
  const {parts,locations,suppliers,total,canEdit,branch}=await loadSerials(session,cookieStore);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">کالای سریال‌دار</h1>
        <p className="text-sm text-zinc-500 mt-0.5">
          {total.c > 0 ? `${toFaDigits(total.c)} سریال ثبت‌شده — رهگیری از خرید تا فروش` : "ثبت سریال گوشی، لپ‌تاپ و کالای ارزشمند برای رهگیری کامل"}
        </p>
      </div>
      <SerialsClient
        key={branch??'all'}
        canEdit={canEdit}
        parts={JSON.parse(JSON.stringify(parts))}
        locations={JSON.parse(JSON.stringify(locations))}
        suppliers={JSON.parse(JSON.stringify(suppliers))}
      />
    </div>
  );
}

async function loadSerials(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>){
 {const app=await readyApplicationPostgres();return new PostgresSerials(app.database,app.schema).page(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value));}

}
