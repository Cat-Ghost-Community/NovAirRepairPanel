import type {ReactNode} from 'react';
import {getCurrencyUnit} from '@/lib/format';
import {cookies,headers} from 'next/headers';
import {redirect,notFound} from 'next/navigation';
import {PanelShell} from '@/components/panel-shell';
import { type Session } from '@/lib/auth';
import { BRANCH_COOKIE, canSwitchBranch } from '@/lib/branch';

import {pagePermission} from '@/lib/page-permissions';
import {postgresShellState} from '@/lib/db/pg-shell';
import {hasPerm} from '@/lib/perms-shared';

export default async function PanelLayout({children}:{children:ReactNode}){
 const cookieStore=await cookies(),pathname=(await headers()).get('x-repaid-path')??'/';
 let session:Session|null,branches:Array<{id:number;name:string}>,perms:string[],scope:{branchId:number|null}|null;
 let currencyUnit=getCurrencyUnit();
 {
  const state=await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get(BRANCH_COOKIE)?.value);
  ({session,branches,scope}=state);perms=state.permissions;
  currencyUnit=state.currencyUnit;
  if(!session)redirect('/login');
  if(!hasPerm(perms,pagePermission(pathname)))notFound();
 }
 return <PanelShell currencyUnit={currencyUnit} user={session.user} branches={branches} perms={perms} activeBranchId={scope?.branchId??null} canSwitchBranch={canSwitchBranch(session.user.role)}>{children}</PanelShell>;
}
