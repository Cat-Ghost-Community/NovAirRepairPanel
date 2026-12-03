import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { hasPageAccess } from "./page-permissions";

import {postgresShellState} from './db/pg-shell';

/** Called by each page on every navigation: shared layouts can be reused by Next.js. */
export async function requirePageAccess(pathname: string) {
  return (await requirePageContext(pathname)).session;
}

export async function requirePageContext(pathname: string) {
  const store=await cookies(),token=store.get('repaid_session')?.value;
  const state=await postgresShellState(token,store.get('repaid_branch')?.value);
  if(!state.session)redirect('/login');
  if(!hasPageAccess(state.permissions,pathname))notFound();
  return {...state,session:state.session,token};
}
