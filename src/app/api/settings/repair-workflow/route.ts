
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';

import {NextRequest} from 'next/server';

export const dynamic='force-dynamic';
export function GET(req:NextRequest){return postgresRepairWorkflowHttp(req,'settings');}
export async function POST(req:NextRequest){return postgresRepairWorkflowHttp(req,'settings');}
