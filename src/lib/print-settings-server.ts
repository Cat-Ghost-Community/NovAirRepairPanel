import {parsePrintSettings,PRINT_SETTING_KEYS} from './print-settings';

import {readyApplicationPostgres} from './db/pg-application';
import {postgresRelation} from './db/postgres-auth';

export async function currentPrintSettings(){

  const {database,schema}=await readyApplicationPostgres();
  const rows=(await database.query(`SELECT key,value FROM ${postgresRelation(schema,'settings')} WHERE key=ANY($1::text[])`,[PRINT_SETTING_KEYS])).rows;
  return parsePrintSettings(Object.fromEntries(rows.map(row=>[String(row.key),row.value])));
}
