import {HttpError} from '../http-error';
import {postgresRelation} from './postgres-auth';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

/** Reserve outside the protected operation so failed password/code checks consume the budget. */
export async function reserveReauthentication(db:PostgresDatabase,schema:string,userId:number,action:'password'|'totp'){
 if(db.isTransaction())throw Error('Reauthentication admission requires a standalone write');
 const attempts=postgresRelation(schema,'login_attempts'),now=Date.now(),cutoff=now-300000;
 const {rows:[row]}=await db.query(`INSERT INTO ${attempts}(key,count,window_start) VALUES($1,1,$2)
 ON CONFLICT(key) DO UPDATE SET count=CASE WHEN ${attempts}.window_start<=$3 THEN 1 ELSE LEAST(${attempts}.count+1,7) END,
 window_start=CASE WHEN ${attempts}.window_start<=$3 THEN EXCLUDED.window_start ELSE ${attempts}.window_start END RETURNING count`,
 [`reauth:${action}:${userId}`,now,cutoff]);
 if(safePostgresInteger(row.count)>6)throw new HttpError(429,'تلاش‌های زیادی ثبت شده است. پنج دقیقه دیگر دوباره تلاش کنید.');
}
