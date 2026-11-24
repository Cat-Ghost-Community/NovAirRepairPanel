
import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresReadiness} from '@/lib/db/pg-database-health';

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    {
      const {database,schema}=await readyApplicationPostgres(),{ready}=await postgresReadiness(database,schema);
      return Response.json({status:ready?'ready':'not_ready',engine:'postgres',integration_only:postgresIntegration()!.integrationOnly,application_wide_ready:ready&&!postgresIntegration()!.integrationOnly},{status:ready?200:503,headers:{'Cache-Control':'no-store'}});
    }

} catch {
    return Response.json({ status: "not_ready" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
