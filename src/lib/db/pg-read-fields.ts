import {HttpError} from '../http-error';

/** Decode named text projections without widening SQL values to untyped UI data. */
export function postgresTextFields<K extends string>(row:Record<string,unknown>,fields:readonly K[]):Record<K,string|null>{
 const result={} as Record<K,string|null>;
 for(const field of fields){const value=row[field];if(value!==null&&typeof value!=='string')throw Error('Invalid PostgreSQL text projection: '+field);result[field]=value;}
 return result;
}

export function requirePostgresReadFields<T extends object,K extends keyof T>(row:T,fields:readonly K[]):asserts row is T&{[P in K]-?:NonNullable<T[P]>}{
 for(const field of fields)if(row[field]==null)throw new HttpError(409,'اطلاعات سند کامل نیست و به بررسی مستقل نیاز دارد.');
}
