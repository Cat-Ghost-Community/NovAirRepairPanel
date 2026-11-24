
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';

import {NextRequest} from 'next/server';

export async function POST(req:NextRequest){return postgresRepairWorkflowHttp(req,'claim');}
