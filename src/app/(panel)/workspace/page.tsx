
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresWorkspaceData} from '@/lib/db/pg-workspace';
import {requirePageAccess} from '@/lib/page-access';
import {cookies} from 'next/headers';
import {WorkspaceClient} from './workspace-client';

export const dynamic='force-dynamic';
export default async function WorkspacePage(){
 await requirePageAccess('/workspace');
 {
  const store=await cookies(),token=store.get('repaid_session')?.value,branch=store.get('repaid_branch')?.value;
  const state=await postgresShellState(token,branch),{database,schema}=await readyApplicationPostgres();
  return <WorkspaceClient key={state.session?.user.id+':'+(branch??'default')} initialData={await postgresWorkspaceData(database,schema,token,state.scope?.branchId??null)}/>;
 }

// The server/client boundary receives plain serialized values.

}
