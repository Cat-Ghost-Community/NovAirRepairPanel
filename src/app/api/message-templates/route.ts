
import {postgresSmsHttp} from '@/lib/db/pg-sms-http';
import type {NextRequest} from 'next/server';

export async function GET(req:NextRequest){return postgresSmsHttp(req,'templates');
  }
export async function POST(req:NextRequest){return postgresSmsHttp(req,'templates');
  }
