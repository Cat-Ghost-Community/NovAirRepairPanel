import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { pagePermission } from "./page-permissions";

import {postgresShellState} from './db/pg-shell';
import {hasPerm} from './perms-shared';

/** Called by each page on every navigation: shared layouts can be reused by Next.js. */
export async function requirePageAccess(pathname: string) {
  const store=await cookies(),state=await postgresShellState(store.get('repaid_session')?.value,store.get('repaid_branch')?.value);
  if(!state.session)redirect('/login');
  if(!hasPerm(state.permissions,pagePermission(pathname)))notFound();
  return state.session;
}
