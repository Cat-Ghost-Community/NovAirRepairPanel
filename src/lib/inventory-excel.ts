import {inflateRawSync,crc32} from 'node:zlib';
import * as XLSX from 'xlsx';
import {HttpError} from './http-error';
import {toEnDigits} from './format';
import {rial,quantityValue} from './money';
import {validateId} from './validate-id';

export const INVENTORY_EXCEL_MAX_BYTES=10*1024*1024;
const MAX_EXPANDED=32*1024*1024;
function invalid(message='فایل اکسل معتبر نیست.'):never{throw new HttpError(400,message);}
/** XLSX uses ZIP. Validate bounded real expansion before handing bytes to the
 * workbook parser; trusting advertised sizes alone leaves forged archives open.
 * ZIP32 stored/deflate records: PKWARE APPNOTE 6.3.10 sections 4.3.7/12/16.
 * https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT */
export function checkInventoryWorkbookArchive(bytes:Buffer){
 if(bytes.length>INVENTORY_EXCEL_MAX_BYTES)throw new HttpError(413,'فایل اکسل حداکثر ده مگابایت باشد.');
 if(bytes.length<4)return;if(bytes.readUInt32LE(0)!==0x04034b50){if(bytes[0]===0x50&&bytes[1]===0x4b)invalid();return;}
 let end=-1;for(let at=bytes.length-22;at>=Math.max(0,bytes.length-65557);at--)if(bytes.readUInt32LE(at)===0x06054b50&&at+22+bytes.readUInt16LE(at+20)===bytes.length){end=at;break;}
 if(end<0)invalid();const entries=bytes.readUInt16LE(end+10),size=bytes.readUInt32LE(end+12),start=bytes.readUInt32LE(end+16);
 if(bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||bytes.readUInt16LE(end+8)!==entries||entries<1||entries>512||start+size!==end)invalid('ساختار آرشیو اکسل پشتیبانی نمی‌شود.');
 const ranges:{start:number;end:number}[]=[],names=new Set<string>();let cursor=start,expanded=0;
 const checkExtra=(at:number,length:number)=>{const end=at+length;if(end>bytes.length)invalid();while(at<end){if(at+4>end)invalid();const tag=bytes.readUInt16LE(at),size=bytes.readUInt16LE(at+2);if(tag===1||at+4+size>end)invalid('آرشیو ZIP64 برای این ورود کوچک پشتیبانی نمی‌شود.');at+=4+size;}};
 for(let index=0;index<entries;index++){
  if(cursor+46>end||bytes.readUInt32LE(cursor)!==0x02014b50)invalid();
  const flags=bytes.readUInt16LE(cursor+8),method=bytes.readUInt16LE(cursor+10),checksum=bytes.readUInt32LE(cursor+16),compressed=bytes.readUInt32LE(cursor+20),plain=bytes.readUInt32LE(cursor+24),nameLength=bytes.readUInt16LE(cursor+28),extra=bytes.readUInt16LE(cursor+30),comment=bytes.readUInt16LE(cursor+32),local=bytes.readUInt32LE(cursor+42),name=bytes.subarray(cursor+46,cursor+46+nameLength);
  if(cursor+46+nameLength+extra+comment>end||bytes.readUInt16LE(cursor+34)!==0||flags&~0x080e||![0,8].includes(method)||compressed===0xffffffff||plain===0xffffffff||local+30>start||expanded+plain>MAX_EXPANDED)invalid('آرشیو اکسل بیش از حد بزرگ یا دارای قالب پشتیبانی‌نشده است.');
  const key=name.toString('utf8');if(!nameLength||names.has(key))invalid();names.add(key);expanded+=plain;
  checkExtra(cursor+46+nameLength,extra);
  if(bytes.readUInt32LE(local)!==0x04034b50||bytes.readUInt16LE(local+6)!==flags||bytes.readUInt16LE(local+8)!==method||bytes.readUInt16LE(local+26)!==nameLength)invalid();
  const localCompressed=bytes.readUInt32LE(local+18),localPlain=bytes.readUInt32LE(local+22);if(flags&8?(localCompressed!==0&&localCompressed!==compressed||localPlain!==0&&localPlain!==plain):(localCompressed!==compressed||localPlain!==plain||bytes.readUInt32LE(local+14)!==checksum))invalid();
  if(!bytes.subarray(local+30,local+30+nameLength).equals(name))invalid();const localExtra=bytes.readUInt16LE(local+28);checkExtra(local+30+nameLength,localExtra);const dataAt=local+30+nameLength+localExtra;let after=dataAt+compressed;if(after>start)invalid();
  let decoded:Buffer;try{decoded=method===0?bytes.subarray(dataAt,after):inflateRawSync(bytes.subarray(dataAt,after),{maxOutputLength:Math.max(1,plain)});}catch{invalid('محتوای فشردهٔ اکسل معتبر یا در محدودهٔ مجاز نیست.');}
  if(decoded.length!==plain||crc32(decoded)!==checksum)invalid('محتوای آرشیو اکسل با اندازه یا شناسهٔ صحت تطبیق ندارد.');
  if(flags&8){if(after+12>start)invalid();if(bytes.readUInt32LE(after)===0x08074b50)after+=4;if(after+12>start||bytes.readUInt32LE(after)!==checksum||bytes.readUInt32LE(after+4)!==compressed||bytes.readUInt32LE(after+8)!==plain)invalid();after+=12;}
  ranges.push({start:local,end:after});cursor+=46+nameLength+extra+comment;
 }
 if(cursor!==end)invalid();let next=0;for(const range of ranges.sort((a,b)=>a.start-b.start)){if(range.start!==next)invalid();next=range.end;}if(next!==start)invalid();
}

export type InventorySpreadsheetRow={id:number|null;purchase_price:number|null;price:number|null;min_stock:number|null;barcode:string|null;row:number};
export function parseInventorySpreadsheet(bytes:Buffer):InventorySpreadsheetRow[]{
 checkInventoryWorkbookArchive(bytes);let workbook:XLSX.WorkBook;
 try{workbook=XLSX.read(bytes,{type:'buffer',sheetRows:20002,cellFormula:false,cellHTML:false,cellStyles:false,cellText:false});}catch{invalid();}
 const sheet=workbook.Sheets[workbook.SheetNames[0]];if(!sheet)invalid();const range=XLSX.utils.decode_range(sheet['!fullref']??sheet['!ref']??'A1');if(range.e.r>20000||range.e.c>63)throw new HttpError(413,'اکسل حداکثر بیست هزار ردیف و ۶۴ ستون داشته باشد.');
 const raw=XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{raw:true,blankrows:false}),ids=new Set<number>();
 const money=(value:unknown)=>{if(value==null||value==='')return null;return rial(typeof value==='string'?toEnDigits(value).replace(/[,٬]/g,'').trim():value);};
 return raw.map((row,index)=>{
  try{
   const rawId=row['شناسه']??row.id,id=rawId==null||rawId===''||rawId===0?null:validateId(rawId);if(id!=null&&ids.has(id))invalid('شناسهٔ کالا در اکسل تکرار شده است.');if(id!=null)ids.add(id);
   const minimum=row['حداقل موجودی']??row.min_stock,barcode=row['بارکد']??row.barcode;if(typeof barcode==='number'&&!Number.isSafeInteger(barcode))invalid('بارکد بلند را به صورت متن در اکسل ذخیره کنید.');const code=barcode==null||barcode===''?null:String(barcode).trim();if(code&&(code.length>160||code.includes('\0')))invalid();
   return {id,purchase_price:money(row['قیمت خرید']??row.purchase_price),price:money(row['قیمت فروش']??row.price),min_stock:minimum==null||minimum===''?null:quantityValue(typeof minimum==='string'?toEnDigits(minimum).replace(/[,٬]/g,'').trim():minimum),barcode:code,row:index+2};
  }catch(error){throw new HttpError(400,`ردیف ${index+2}: ${error instanceof Error?error.message:'اطلاعات معتبر نیست.'}`);}
 });
}
