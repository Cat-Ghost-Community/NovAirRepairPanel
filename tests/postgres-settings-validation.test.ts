import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {validateSettingValues} from '../src/lib/settings-validation';
import {settingsOperationPayload} from '../src/lib/db/pg-settings';
import {documentPrintCss,parsePrintSettings,printProfile} from '../src/lib/print-settings';

it('shares bounded settings validation while preserving exact public settings contracts',()=>{
 assert.deepEqual(validateSettingValues({currency_unit:'rial',print_paper:'a5','chat.max_file_mb':'20.3',ticket_prefix:'INV-',sms_api_key:''},'owner'),{currency_unit:'rial',print_paper:'a5','chat.max_file_mb':'20',ticket_prefix:'INV-'});
 for(const values of [{unknown:'1'},{currency_unit:'usd'},{print_margin:'99'},{tax_rate:'101'},{ticket_prefix:'../'},{business_name:' '},{business_name:'a\0b'},{'chat.allowed_ext':'exe,js'}])assert.throws(()=>validateSettingValues(values,'owner'));
});
it('keeps gateway changes restricted to senior administrators and rejects unsafe provider URLs',()=>{
 assert.throws(()=>validateSettingValues({sms_provider:'smsir'},'manager'),error=>(error as {status:number}).status===403);assert.throws(()=>validateSettingValues({sms_provider:'unknown'},'owner'));assert.throws(()=>validateSettingValues({postal_api_url:'file:///private'},'owner'));assert.throws(()=>validateSettingValues({sms_webhook_url:'http://127.0.0.1/'},'owner'));assert.equal(validateSettingValues({sms_provider:'smsir',sms_auto_send:'0'},'owner').sms_provider,'smsir');
});
it('uses server-keyed request identities for credentials without leaking raw values into receipts',()=>{
 const previous=process.env.REPAID_ENCRYPTION_KEY,secret=randomBytes(32).toString('hex');process.env.REPAID_ENCRYPTION_KEY=secret;
 try{const values={sms_api_key:'private-provider-key',postal_api_url:'https://provider.invalid/?token=private',business_name:'Workshop'},first=settingsOperationPayload(values);assert.equal(first.business_name,'Workshop');assert.match(first.sms_api_key,/^hmac:[a-f0-9]{64}$/);assert(!JSON.stringify(first).includes('private'));assert.deepEqual(settingsOperationPayload(values),first);process.env.REPAID_ENCRYPTION_KEY=randomBytes(32).toString('hex');assert.notDeepEqual(settingsOperationPayload(values),first);delete process.env.REPAID_ENCRYPTION_KEY;assert.throws(()=>settingsOperationPayload(values),error=>(error as {status:number}).status===503);}finally{if(previous===undefined)delete process.env.REPAID_ENCRYPTION_KEY;else process.env.REPAID_ENCRYPTION_KEY=previous;}
});
it('validates independent print profiles and keeps inherited values and CSS safe',()=>{
 const raw=JSON.stringify({invoice:{print_orientation:'landscape',print_accent:'#224466',print_footer:'شرایط پرداخت'},receipt:{print_receipt_paper:'roll'}});
 const settings=parsePrintSettings(validateSettingValues({print_profiles:raw,business_phone:'02112345678'},'owner'));
 const invoice=printProfile(settings,'invoice'),receipt=printProfile(settings,'receipt');
 assert.equal(invoice.business_phone,'02112345678');
 assert.equal(invoice.print_footer,'شرایط پرداخت');
 assert.equal(receipt.print_footer,'');
 assert.match(documentPrintCss(invoice,undefined,'invoice'),/@page document-invoice\{size:A4 landscape;/);
 assert.match(documentPrintCss(receipt,undefined,'receipt'),/@page document-receipt\{size:80mm 297mm;margin:3mm;/);
 for(const profiles of [{unknown:{}},{invoice:{print_profiles:'{}'}},{invoice:{print_accent:'red;@import url(x)'}}]){
  assert.throws(()=>validateSettingValues({print_profiles:JSON.stringify(profiles)},'owner'));
 }
});
