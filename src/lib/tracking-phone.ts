/** The public lookup accepts Persian/Arabic digits and the existing Iranian
 * international prefixes for either the recorded mobile or landline. */
export function trackingPhone(value:unknown){
 const digits=String(value??'').replace(/[۰-۹٠-٩]/g,char=>String('۰۱۲۳۴۵۶۷۸۹'.includes(char)?'۰۱۲۳۴۵۶۷۸۹'.indexOf(char):'٠١٢٣٤٥٦٧٨٩'.indexOf(char))).replace(/\D/g,'');
 return digits.startsWith('0098')?'0'+digits.slice(4):digits.startsWith('98')?'0'+digits.slice(2):digits;
}
