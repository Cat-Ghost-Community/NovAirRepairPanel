
import {postgresRepairWorkflowHttp} from '@/lib/db/pg-repair-workflow-http';
import {NextRequest} from 'next/server';

export function GET(req:NextRequest){return postgresRepairWorkflowHttp(req,'available');}
