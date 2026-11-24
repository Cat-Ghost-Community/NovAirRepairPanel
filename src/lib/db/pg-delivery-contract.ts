/** Frozen M28 source projection: new delivery fields require a forward migration. */
export const POSTGRES_DELIVERY_CONSENT_V1='تأیید می‌کنم دستگاه و لوازم همراه مندرج در قبض را تحویل گرفتم و از نتیجهٔ تعمیر و هزینهٔ نهایی اطلاع دارم.';
export const TRACKED_DELIVERY_NOTE='تأیید تحویل و امضا توسط مشتری در صفحهٔ پیگیری';
export function deliveryProjection(alias:string){
 if(!/^[a-z]+$/.test(alias))throw Error('Internal delivery projection alias required');
 const fields=['status_id','work_version','delivered_at','completed_at','delivery_signed_name','delivery_signed_at','delivered_by','updated_at','postal_tracking','postal_sent_at'];
 return `jsonb_build_object(${fields.map(field=>"'"+field+"',"+alias+'.'+field).join(',')},'signature_sha256',CASE WHEN ${alias}.delivery_signature IS NULL THEN NULL ELSE encode(sha256(convert_to(${alias}.delivery_signature,'UTF8')),'hex') END)`;
}
