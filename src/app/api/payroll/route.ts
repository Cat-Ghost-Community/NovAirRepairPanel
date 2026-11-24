
import {postgresPayrollHttp} from '@/lib/db/pg-payroll-http';

import { NextRequest } from "next/server";

export async function GET(req:NextRequest){return postgresPayrollHttp(req,false);
 }

export async function POST(req:NextRequest){return postgresPayrollHttp(req,false);
 }
