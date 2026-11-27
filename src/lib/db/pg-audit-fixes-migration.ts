import {postgresRelation} from './postgres-auth';

export function postgresAuditFixStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 const subscriptions=q('notification_push_subscriptions');
 const searchIndexes=['customers','devices','parts','suppliers','repair_tickets','invoices'];
 return [
  `ALTER TABLE ${subscriptions} DROP CONSTRAINT notification_push_subscriptions_pkey,
     DROP CONSTRAINT notification_push_subscriptions_endpoint_hash_key, ADD PRIMARY KEY(endpoint_hash)`,
  `CREATE INDEX pg_notification_push_session ON ${subscriptions}(user_id,session_token)`,
  `CREATE OR REPLACE FUNCTION ${q('pg_search_trigrams')}(source text) RETURNS text[]
   LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $sql$
    SELECT COALESCE(array_agg(DISTINCT substring(value FROM position FOR 3)),ARRAY[]::text[])
    FROM (SELECT lower(source COLLATE "default") value) normalized
    CROSS JOIN LATERAL generate_series(1,char_length(value)-2) AS position
   $sql$`,
  ...searchIndexes.map(table=>`REINDEX INDEX ${q('pg_search_'+table+'_trigrams')}`),
  `ALTER TABLE ${q('account_totp')} ADD COLUMN pending_secret text, ADD COLUMN pending_session text`,
 ];
}
