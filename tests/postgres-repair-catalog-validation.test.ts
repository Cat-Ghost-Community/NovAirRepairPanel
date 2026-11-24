import {it} from 'node:test';
import assert from 'node:assert/strict';
import {repairCatalogFields} from '../src/lib/db/pg-repair-catalog';

it('accepts exact rial service prices and nullable duration with explicit defaults',()=>{
 const fields=repairCatalogFields('services',{name:' Diagnosis ',price:'9007199254740991',duration_min:''},true);assert.equal(fields.name,'Diagnosis');assert.equal(fields.price,Number.MAX_SAFE_INTEGER);assert.equal(fields.duration_min,null);assert.equal(fields.warranty_days,90);
 for(const price of [-1,0.1,NaN,Infinity,'9007199254740992'])assert.throws(()=>repairCatalogFields('services',{name:'Invalid',price},true));
});
it('bounds question types, options, flags and sort values',()=>{
 const fields=repairCatalogFields('questions',{label:'Question',type:'select',options:['One','Two'],is_required:true},true);assert.equal(fields.options,'["One","Two"]');assert.equal(fields.is_required,1);assert.equal(fields.show_on_receipt,1);
 for(const input of [{type:'script'},{is_active:'false'},{options:{hidden:true}},{options:[{}]},{sort:-1},{label:'\0'}])assert.throws(()=>repairCatalogFields('questions',input));
});
it('rejects lossy duration and money inputs while retaining template JSON arrays',()=>{
 const fields=repairCatalogFields('templates',{name:'Original template',services:[{id:2,qty:1}],parts:[],est_cost:100},true);assert.equal(fields.services,'[{"id":2,"qty":1}]');assert.equal(fields.est_cost,100);
 assert.throws(()=>repairCatalogFields('templates',{est_duration_hours:1.5}));assert.throws(()=>repairCatalogFields('tariffs',{labor_price:1.2}));assert.throws(()=>repairCatalogFields('tariffs',{warranty_days:36501}));
});
