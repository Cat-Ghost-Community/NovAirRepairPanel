/** Session timestamps are stored as text. The PostgreSQL pool interprets
 * historical timestamps without a zone as UTC, like the original store. */
export function postgresSessionExpiry(column: 'expires_at' | 's.expires_at') {
 const timestamp = '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?([Zz]|[+-][0-9]{2}(:?[0-9]{2})?)?$';
 return `CASE WHEN ${column} ~ '${timestamp}' AND pg_input_is_valid(${column},'timestamp with time zone')
   THEN ${column}::timestamptz END`;
}
