
import {postgresWorkspaceHttp} from '@/lib/db/pg-workspace-http';
import type {NextRequest} from 'next/server';

export async function GET(req:NextRequest){return postgresWorkspaceHttp(req);}
export async function POST(req:NextRequest){return postgresWorkspaceHttp(req);}
