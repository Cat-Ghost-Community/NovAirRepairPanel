import {it} from 'node:test';
import assert from 'node:assert/strict';
import {supplierListFields,supplierListQuantity,supplierListLineTotal} from '../src/lib/db/pg-supplier-list';

it('preserves fractional planning quantities and rejects invalid or overprecise input',()=>{
 assert.equal(supplierListQuantity('1.000001'),'1.000001');assert.equal(supplierListQuantity('2.500000'),'2.5');assert.equal(supplierListQuantity(1000000),'1000000');
 for(const value of [0,-1,'1.0000001','1e2','1000000.000001',null,{},true])assert.throws(()=>supplierListQuantity(value));
});
it('validates public planning edits without allowing purchase links or provenance rewrites',()=>{
 assert.deepEqual(supplierListFields({name:'Cable',qty:'0.5',est_cost:'25'},true),{name:'Cable',qty:'0.5',est_cost:25,note:null,priority:'normal',part_id:null,unit:null});
 assert.throws(()=>supplierListFields({po_id:42,branch_id:2}));assert.throws(()=>supplierListFields({status:'sent'}));assert.throws(()=>supplierListFields({est_cost:1.2}));assert.throws(()=>supplierListFields({name:' '}));
 assert.equal(supplierListFields({status:'purchased'}).status,'purchased');assert(supplierListFields({status:'purchased'}).done_at);assert.equal(supplierListFields({status:'pending'}).done_at,null);
});
it('rounds line estimates exactly in rials and rejects totals outside the supported range',()=>{
 assert.equal(supplierListLineTotal(25,'0.5'),13);assert.equal(supplierListLineTotal('9007199254740991','1'),Number.MAX_SAFE_INTEGER);assert.throws(()=>supplierListLineTotal('9007199254740991','2'));
});
