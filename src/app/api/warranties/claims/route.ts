import type {NextRequest} from 'next/server';
import {getDb} from '@/lib/db/schema';
import {requireSession,ok,fail,readJson} from '@/lib/api';
import {createWarrantyClaim,changeWarrantyClaim} from '@/lib/warranty';
export async function POST(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(createWarrantyClaim(getDb(),session,req.cookies.get('repaid_branch')?.value,body,req.headers.get('idempotency-key')));}catch(error){return fail(error);}}
export async function PATCH(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(changeWarrantyClaim(getDb(),session,req.cookies.get('repaid_branch')?.value,body,req.headers.get('idempotency-key')));}catch(error){return fail(error);}}
export async function DELETE(req:NextRequest){try{const session=requireSession(req),body=await readJson<Record<string,unknown>>(req);return ok(changeWarrantyClaim(getDb(),session,req.cookies.get('repaid_branch')?.value,body,req.headers.get('idempotency-key'),true));}catch(error){return fail(error);}}
