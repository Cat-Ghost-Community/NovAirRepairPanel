import {it} from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {inventoryPriceChange} from '../src/lib/db/pg-inventory-tools';
import {parseInventorySpreadsheet,checkInventoryWorkbookArchive,INVENTORY_EXCEL_MAX_BYTES} from '../src/lib/inventory-excel';

function workbook(rows:Record<string,unknown>[],compression=true){const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(rows),'Parts');return XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression}) as Buffer;}
it('bounds bulk price actions without float-based currency adjustment',()=>{
 assert.deepEqual(inventoryPriceChange({percent:'12.5'}),{percent:12.5,direction:'up',field:'price',category:null});
 for(const body of [{percent:0},{percent:201},{percent:101,direction:'down'},{percent:10,field:'avg_cost'},{percent:10,direction:'sideways'}])assert.throws(()=>inventoryPriceChange(body));
});
it('parses stored and deflated workbooks with exact rial inputs and fractional thresholds',()=>{
 for(const compression of [false,true]){const rows=parseInventorySpreadsheet(workbook([{'شناسه':1,'قیمت خرید':'۱٬۲۳۴','قیمت فروش':2500,'حداقل موجودی':'0.5','بارکد':'0012345678901234567890','موجودی':999}],compression));assert.deepEqual(rows,[{id:1,purchase_price:1234,price:2500,min_stock:0.5,barcode:'0012345678901234567890',row:2}]);}
});
it('rejects invalid money, duplicate identities, excessive expansion and damaged archive evidence',()=>{
 assert.throws(()=>parseInventorySpreadsheet(workbook([{id:1,price:1.5}])));assert.throws(()=>parseInventorySpreadsheet(workbook([{id:1,price:1},{id:1,price:2}])));assert.throws(()=>parseInventorySpreadsheet(workbook([{id:1,barcode:Number.MAX_SAFE_INTEGER+1}])));assert.throws(()=>checkInventoryWorkbookArchive(Buffer.alloc(INVENTORY_EXCEL_MAX_BYTES+1)));
 const bytes=workbook([{id:1,price:100}]),end=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06])),central=bytes.readUInt32LE(end+16),forged=Buffer.from(bytes);forged.writeUInt32LE(40*1024*1024,central+24);assert.throws(()=>checkInventoryWorkbookArchive(forged));
 const corrupt=Buffer.from(bytes);corrupt[30+corrupt.readUInt16LE(26)+corrupt.readUInt16LE(28)]^=1;assert.throws(()=>checkInventoryWorkbookArchive(corrupt));
 const hidden=Buffer.concat([bytes.subarray(0,central),Buffer.from([0]),bytes.subarray(central)]);hidden.writeUInt32LE(central+1,end+1+16);assert.throws(()=>checkInventoryWorkbookArchive(hidden));
});
