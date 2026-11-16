import type {NextRequest} from 'next/server';
import {requireSession,readJson,ok,fail} from '@/lib/api';
import {getDb} from '@/lib/db/schema';
import {workspaceData,writeWorkspace} from '@/lib/workspace';
export async function GET(req:NextRequest){try{return ok(workspaceData(getDb(),requireSession(req),req.cookies.get('repaid_branch')?.value,Object.fromEntries(req.nextUrl.searchParams)));}catch(error){return fail(error);}}
export async function POST(req:NextRequest){try{const session=requireSession(req),body=await readJson(req);return ok(writeWorkspace(getDb(),session,body,req.headers.get('idempotency-key')));}catch(error){return fail(error);}}
