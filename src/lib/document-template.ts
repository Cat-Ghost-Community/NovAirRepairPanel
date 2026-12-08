const blockTitles={
 header:'سربرگ و شناسهٔ سند',party:'طرف حساب',tracking:'رهگیری',items:'اقلام و جزئیات',totals:'جمع‌بندی',
 payments:'دریافت و پرداخت',checks:'چک‌ها',notes:'یادداشت',terms:'شرایط',signature:'ثبت امضای دستی',
 evidence:'سند امضاشده',footer:'پابرگ',custom:'متن سفارشی',content:'محتوای سند',
} as const;
export type DocumentBlock=keyof typeof blockTitles;
type BlockDefinition={id:DocumentBlock;label:string;required:boolean};
const lineFields=[
 ['description','شرح',true],['quantity','تعداد',true],['unitPrice','قیمت واحد',true],['lineTotal','جمع',true],
] as const;
const fieldCatalog={
 invoice:[lineFields[0],['kind','نوع قلم',false],...lineFields.slice(1,3),['discount','تخفیف',true],lineFields[3]],
 estimate:lineFields,
 receipt:[
  ['device','نوع دستگاه',true],['model','برند و مدل',true],['imei','IMEI',false],['serial','سریال',false],['color','رنگ',false],
  ['problem','ایراد اعلامی',true],['condition','وضعیت ظاهری',false],['accessories','لوازم همراه',false],['repairType','نوع تعمیر',false],
  ['dueDate','تحویل تخمینی',false],['diagnosisFee','هزینه عیب‌یابی',true],['security','اطلاعات امنیتی',false],
 ],
 'group-receipt':[
  ['sequence','ردیف',false],['device','دستگاه',true],['serial','سریال / IMEI',false],
  ['problem','ایراد اعلامی',true],['ticket','شماره پذیرش',true],['paid','خالص دریافت قطعی',true],
 ],
} as const;
export type DocumentField=(typeof fieldCatalog)[keyof typeof fieldCatalog][number][0];
const primaryBlocks:Record<string,DocumentBlock[]>={
 invoice:['header','party','items','totals','payments','checks','notes','signature','terms'],
 estimate:['header','party','items','totals','notes','evidence','signature','tracking','terms'],
 receipt:['header','party','tracking','items','totals','terms','evidence','signature'],
 'group-receipt':['header','party','items','totals','terms','signature'],
 statement:['header','party','totals','items','payments','notes','terms'],
 'purchase-order':['header','party','items','totals','notes'],
};
const variants=['corporate','classic','minimal'] as const;
const tables=['grid','banded','ruled'] as const;
export type DocumentTemplate={
 order:DocumentBlock[];
 hidden:DocumentBlock[];
 titles:Partial<Record<DocumentBlock,string>>;
 variant:typeof variants[number];
 table:typeof tables[number];
 pageNumbers:boolean;
 watermark:string;
 customText:string;
 terms:string;
 fieldOrder:DocumentField[];
 hiddenFields:DocumentField[];
 fieldTitles:Partial<Record<DocumentField,string>>;
};
const defaults:DocumentTemplate={order:[],hidden:[],titles:{},variant:'corporate',table:'banded',pageNumbers:true,watermark:'',customText:'',terms:'',fieldOrder:[],hiddenFields:[],fieldTitles:{}};

export function documentBlocks(kind:string):BlockDefinition[]{
 const sequence=Object.hasOwn(primaryBlocks,kind)?primaryBlocks[kind]:null;
 const required:DocumentBlock[]=sequence?['header','party','items','totals','evidence']:['content'];
 if(kind==='estimate')required.push('notes');
 return [...(sequence??['header','content'] as DocumentBlock[]),'custom' as const,'footer' as const]
  .map(id=>({id,label:blockTitles[id],required:required.includes(id)}));
}

function plainText(value:unknown,limit:number,singleLine=false){
 return typeof value==='string'&&value.length<=limit&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)&&(!singleLine||!/[\r\n\t]/.test(value));
}
function isBlock(value:unknown):value is DocumentBlock{return typeof value==='string'&&Object.hasOwn(blockTitles,value);}
function configuredFields(kind?:string){
 return kind?Object.hasOwn(fieldCatalog,kind)?fieldCatalog[kind as keyof typeof fieldCatalog]:[]:Object.values(fieldCatalog).flat();
}
function validArrangement<T extends string>(
 order:unknown,hidden:unknown,titles:unknown,
 valid:(id:unknown)=>id is T,mandatory:(id:T)=>boolean,
){
 return Array.isArray(order)&&Array.isArray(hidden)&&!!titles&&typeof titles==='object'&&!Array.isArray(titles)&&
  [order,hidden].every(ids=>new Set(ids).size===ids.length&&ids.every(valid))&&
  hidden.every(id=>!mandatory(id))&&Object.entries(titles).every(([id,title])=>valid(id)&&plainText(title,100,true));
}
export function readDocumentTemplate(value:string,kind?:string):DocumentTemplate|null{
 if(value.length>8000)return null;
 try{
  const parsed:unknown=JSON.parse(value);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).some(key=>!Object.hasOwn(defaults,key)))return null;
  const data={...defaults,...parsed} as DocumentTemplate;
  if(!variants.includes(data.variant)||!tables.includes(data.table)||typeof data.pageNumbers!=='boolean'||
     !plainText(data.watermark,80,true)||!plainText(data.customText,1200)||!plainText(data.terms,1500))return null;
  const catalog=kind?documentBlocks(kind):null;
  const valid=(id:unknown):id is DocumentBlock=>isBlock(id)&&(!catalog||catalog.some(block=>block.id===id));
  if(!validArrangement(data.order,data.hidden,data.titles,valid,id=>Boolean(catalog?.find(block=>block.id===id)?.required)))return null;
  const fields=configuredFields(kind);
  const validField=(id:unknown):id is DocumentField=>fields.some(([field])=>field===id);
  if(!validArrangement(data.fieldOrder,data.hiddenFields,data.fieldTitles,validField,id=>Boolean(kind&&fields.find(([field])=>field===id)?.[2])))return null;
  return data;
 }catch{return null;}
}
export function documentTemplate(value:string,kind:string){
 return readDocumentTemplate(value,kind)??defaults;
}
export function orderedDocumentBlocks(kind:string,template:DocumentTemplate){
 const available=documentBlocks(kind);
 const order=[...new Set([...template.order,...available.map(block=>block.id)])];
 return order.flatMap(id=>available.filter(block=>block.id===id));
}
export function orderedDocumentFields(kind:string,template:DocumentTemplate){
 const available=configuredFields(kind).map(([id,label,required])=>({id,label,required}));
 const order=[...new Set([...template.fieldOrder,...available.map(field=>field.id)])];
 return order.flatMap(id=>available.filter(field=>field.id===id)).map(field=>({
  ...field,title:template.fieldTitles[field.id]||field.label,hidden:template.hiddenFields.includes(field.id),
 }));
}
