import {postgresRelation} from './postgres-auth';

export const searchFields = {
 customers:['first_name','last_name','company','mobile','email','code'],
 devices:['model','brand','serial','imei'],
 parts:['name','sku','barcode','compatibility'],
 suppliers:['name','company','phone'],
 repair_tickets:['number'],
 invoices:['number'],
} as const;

export function searchDocument(table:keyof typeof searchFields,alias=''){
 return searchFields[table].map(field=>`COALESCE(${alias?alias+'.':''}${field},'')`).join("||' '||");
}

export function postgresReliabilityStatements(schema:string){
 const q=(name:string)=>postgresRelation(schema,name);
 return [
  `CREATE FUNCTION ${q('pg_search_trigrams')}(source text) RETURNS text[] LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $sql$
   SELECT COALESCE(array_agg(DISTINCT substring(value FROM position FOR 3)),ARRAY[]::text[])
   FROM (SELECT lower(source COLLATE "C") value) normalized
   CROSS JOIN LATERAL generate_series(1,char_length(value)-2) AS position
  $sql$`,
  ...Object.keys(searchFields).map(table=>`CREATE INDEX pg_search_${table}_trigrams ON ${q(table)} USING gin (${q('pg_search_trigrams')}((${searchDocument(table as keyof typeof searchFields)})))`),
  `CREATE TABLE ${q('notification_delivery_leases')}(
    user_id bigint NOT NULL REFERENCES ${q('users')}(id),
    notification_id bigint NOT NULL REFERENCES ${q('notifications')}(id),
    client_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY(user_id,notification_id))`,
  `CREATE TABLE ${q('account_totp')}(
    user_id bigint PRIMARY KEY REFERENCES ${q('users')}(id),
    secret text NOT NULL,
    enrolled_at timestamptz,
    setup_until timestamptz NOT NULL,
    last_step bigint NOT NULL DEFAULT -1,
    recovery_hashes text[] NOT NULL DEFAULT ARRAY[]::text[])`,
  `CREATE TABLE ${q('notification_push_subscriptions')}(
    user_id bigint PRIMARY KEY REFERENCES ${q('users')}(id),
    session_token text NOT NULL REFERENCES ${q('sessions')}(token) ON DELETE CASCADE,
    endpoint_hash text NOT NULL UNIQUE,
    subscription text NOT NULL,
    attempted_at timestamptz)`,
 ];
}
