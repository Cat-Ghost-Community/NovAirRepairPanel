import type {PostgresDatabase} from './postgres';
/** Shared admission keeps ordinary transactions concurrent. Accounting cutover
 * takes exclusive admission before actor/source locks, so its evidence cannot
 * race a committed receipt, stock movement, bank entry or journal. */
export const POSTGRES_FINANCIAL_ADMISSION_SEED=19204400;
export async function lockPostgresFinancialShared(db:PostgresDatabase,schema:string){
 if(!db.isTransaction())throw Error('Financial admission requires its transaction');
 await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,19204400))',[schema]);
}
export async function lockPostgresFinancialExclusive(db:PostgresDatabase,schema:string){
 if(!db.isTransaction())throw Error('Financial cutover requires its transaction');
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,19204400))',[schema]);
}
