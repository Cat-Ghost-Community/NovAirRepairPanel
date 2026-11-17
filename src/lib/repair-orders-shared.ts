export function orderDate(value:string|undefined){
 if(!value)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)return null;
 return value;
}
