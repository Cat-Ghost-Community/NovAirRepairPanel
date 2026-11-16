import type {ReactNode} from 'react';
import {cookies,headers} from 'next/headers';
import {redirect,notFound} from 'next/navigation';
import {PanelShell} from '@/components/panel-shell';
import {effectivePermissions,getSessionByToken,canUser,type Session} from '@/lib/auth';
import {BRANCH_COOKIE,activeBranch,canSwitchBranch} from '@/lib/branch';
import {getDb} from '@/lib/db/schema';
import {pagePermission} from '@/lib/page-permissions';
import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresShellState} from '@/lib/db/pg-shell';
import {hasPerm} from '@/lib/perms-shared';

export default async function PanelLayout({children}:{children:ReactNode}){
 const cookieStore=await cookies(),pathname=(await headers()).get('x-repaid-path')??'/',pg=postgresIntegration();
 let session:Session|null,branches:Array<{id:number;name:string}>,perms:string[],scope:{branchId:number|null}|null;
 if(pg){
  const state=await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get(BRANCH_COOKIE)?.value);
  ({session,branches,scope}=state);perms=state.permissions;
  if(!session)redirect('/login');
  if(!hasPerm(perms,pagePermission(pathname)))notFound();
 }else{
  session=getSessionByToken(cookieStore.get('repaid_session')?.value);
  if(!session)redirect('/login');
  if(!canUser(session,pagePermission(pathname)))notFound();
  const directoryBranch=canSwitchBranch(session.user.role)?null:session.user.branch_id??-1;
  branches=(getDb().prepare('SELECT id,name FROM branches WHERE is_active=1 AND (? IS NULL OR id=?)').all(directoryBranch,directoryBranch) as Array<{id:number;name:string}>).map(branch=>({id:Number(branch.id),name:String(branch.name)}));
  perms=effectivePermissions(session.user.role,session.user.id);
  scope=activeBranch(session,cookieStore.get(BRANCH_COOKIE)?.value);
 }
 return <PanelShell integrationMode={!!pg} user={session.user} branches={branches} perms={perms} activeBranchId={scope?.branchId??null} canSwitchBranch={canSwitchBranch(session.user.role)}>{children}</PanelShell>;
}
