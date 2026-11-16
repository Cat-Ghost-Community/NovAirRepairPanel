import {requirePageAccess} from '@/lib/page-access';
import {cookies} from 'next/headers';
import {WorkspaceClient} from './workspace-client';
import {getSessionByToken} from '@/lib/auth';
import {getDb} from '@/lib/db/schema';
import {workspaceData} from '@/lib/workspace';
import {redirect} from 'next/navigation';
export const dynamic='force-dynamic';
export default async function WorkspacePage(){
 await requirePageAccess('/workspace');
 const cookieStore=await cookies(),session=getSessionByToken(cookieStore.get('repaid_session')?.value);
 if(!session)redirect('/login');
 const branch=cookieStore.get('repaid_branch')?.value;
 // SQLite rows have null prototypes; the server/client boundary needs plain objects.
 return <WorkspaceClient key={session.user.id+':'+(branch??'default')} initialData={structuredClone(workspaceData(getDb(),session,branch,{}))}/>;
}
