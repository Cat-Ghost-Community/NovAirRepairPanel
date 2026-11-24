import {postgresRelation} from './postgres-auth';

/** Minimum stock follows the catalogue's quantity precision, rather than the
 * earlier integer-only minimum-stock column. */
export function postgresInventoryThresholdStatements(schema:string){
 const table=postgresRelation(schema,'parts');
 return [
  `ALTER TABLE ${table} ALTER COLUMN min_stock TYPE numeric USING min_stock::numeric`,
  `ALTER TABLE ${table} ADD CONSTRAINT parts_min_stock_precision CHECK(min_stock IS NULL OR (min_stock>=0 AND min_stock<=9007199254740991 AND min_stock=trunc(min_stock,quantity_precision::integer)))`,
 ];
}
