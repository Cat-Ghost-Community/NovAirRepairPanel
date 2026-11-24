
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresOfficePages} from '@/lib/db/pg-office-pages';

import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";

import LabelsClient from "./labels-client";

export const dynamic = "force-dynamic";

export default async function LabelsPage() {
  await requirePageAccess("/labels");
  {const store=await cookies(),token=store.get('repaid_session')?.value,state=await postgresShellState(token,store.get('repaid_branch')?.value),{database,schema}=await readyApplicationPostgres(),data=await new PostgresOfficePages(database,schema).labels(token,state.scope?.branchId??null);return <LabelsClient parts={data.parts} tickets={data.recentTickets}/>;}

}
