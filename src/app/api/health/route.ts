

import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresMigrationRequired} from '@/lib/db/pg-migrations';

// بررسی سلامت سرور — بدون احراز هویت (در middleware عمومی است)
// برای healthcheck داکر/nginx/systemd و پایش بیرونی.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    {await (await readyApplicationPostgres()).database.query('SELECT 1');return Response.json({status:'ok',database:'ok',engine:'postgres',integration_only:postgresIntegration()!.integrationOnly},{headers:{'Cache-Control':'no-store'}});}

} catch (err) {
    const raw=(err as {code?:unknown})?.code;
    console.error(JSON.stringify({component:'health',code:typeof raw==='string'&&/^[A-Z_0-9]{1,48}$/.test(raw)?raw:'UNKNOWN'}));
    return Response.json(
      err instanceof PostgresMigrationRequired
        ? {status:"error",database:"migration_required",error:"به‌روزرسانی ساختار پایگاه داده لازم است."}
        : {status:"error",database:"unavailable",error:"خطا در دسترسی به دیتابیس"},
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }
}
