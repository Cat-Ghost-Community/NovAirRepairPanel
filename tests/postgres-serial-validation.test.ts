import {it} from 'node:test';
import assert from 'node:assert/strict';
import {serialMetadata} from '../src/lib/db/pg-serials';
it('accepts one-character serials and exact optional costs without inventing stock movements',()=>{
 const value=serialMetadata({part_id:1,serial:' A ',cost:'25',warranty_until:'2030-02-28'});assert.equal(value.serial,'A');assert.equal(value.cost,25);assert.equal(value.warranty_until,'2030-02-28');assert.equal(value.supplier_id,null);assert(!Object.hasOwn(value,'stock'));
});
it('rejects fabricated initial states, invalid dates, unsupported money and malformed provenance',()=>{
 for(const input of [{serial:''},{serial:'x',status:'sold'},{serial:'x',cost:-1},{serial:'x',cost:1.5},{serial:'x',warranty_until:'2030-02-30'},{serial:'x',supplier_id:0},{serial:'x',imei:'a'.repeat(201)}])assert.throws(()=>serialMetadata({part_id:1,...input}));
});
