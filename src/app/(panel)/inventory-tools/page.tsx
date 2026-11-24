import {postgresCookieBranch} from '@/lib/db/pg-branch';
import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresInventoryTools} from '@/lib/db/pg-inventory-tools';
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";

import ToolsClient from "./tools-client";
import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

export default async function InventoryToolsPage() {
  const session=await requirePageAccess('/inventory-tools'),cookieStore=await cookies();
  const {locations,categories,parts}=await loadTools(session,cookieStore);
  return <ToolsClient locations={locations} categories={categories} parts={parts} />;
}

async function loadTools(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>){
 {const app=await readyApplicationPostgres();return new PostgresInventoryTools(app.database,app.schema).page(cookieStore.get('repaid_session')?.value,await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value));}

}
