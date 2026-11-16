import {requirePageAccess} from '@/lib/page-access';
import {cookies} from 'next/headers';
import {WorkspaceClient} from './workspace-client';
export const dynamic='force-dynamic';
export default async function WorkspacePage(){await requirePageAccess('/workspace');return <WorkspaceClient key={(await cookies()).get('repaid_branch')?.value??'default'}/>;}
