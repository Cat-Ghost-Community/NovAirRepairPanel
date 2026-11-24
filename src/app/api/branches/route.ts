import { NextRequest } from "next/server";

import {postgresBranchesHttp} from '@/lib/db/pg-branches';

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return postgresBranchesHttp(req);

}

export async function POST(req: NextRequest) {
  return postgresBranchesHttp(req);

}

export async function PATCH(req: NextRequest) {
  return postgresBranchesHttp(req);

}
