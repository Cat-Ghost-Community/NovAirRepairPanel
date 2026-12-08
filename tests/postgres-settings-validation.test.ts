import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {validateSettingValues} from '../src/lib/settings-validation';
import {settingsOperationPayload} from '../src/lib/db/pg-settings';
import {documentPrintCss,parsePrintSettings,printProfile} from '../src/lib/print-settings';
import {documentTemplate,orderedDocumentBlocks,orderedDocumentFields} from '../src/lib/document-template';
import {htmlDocumentSections} from '../src/components/document-print';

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
it('reorders approved document sections and columns while protecting required content',()=>{
 const receipt={order:['items','header'],hidden:['tracking'],fieldOrder:['problem','model'],hiddenFields:['color'],fieldTitles:{problem:'شرح عیب'},pageNumbers:false,watermark:'رونوشت <آزمون>',customText:'<img src=x>',terms:'شرایط اختصاصی'};
 const raw=JSON.stringify({receipt:{print_template:JSON.stringify(receipt)}});
 const settings=printProfile(parsePrintSettings(validateSettingValues({print_profiles:raw},'owner')),'receipt');
 const template=documentTemplate(settings.print_template,'receipt');
 assert.deepEqual(orderedDocumentBlocks('receipt',template).slice(0,2).map(block=>block.id),['items','header']);
 assert.deepEqual(orderedDocumentFields('receipt',template).slice(0,2).map(field=>field.title),['شرح عیب','برند و مدل']);
 assert.match(documentPrintCss(settings,'a5','receipt'),/content:none/);
 const html=htmlDocumentSections('receipt',settings,{evidence:'Signed evidence',tracking:'QR',terms:'Default conditions'});
 assert.match(html,/Signed evidence/);
 assert.match(html,/data-print-block="tracking" class="document-block-hidden"/);
 assert.match(html,/&lt;img src=x&gt;/);
 assert.match(html,/شرایط اختصاصی/);
 for(const forbidden of [{hidden:['evidence']},{hidden:['totals']},{hiddenFields:['diagnosisFee']},{fieldOrder:['unknown']},{order:['tracking','tracking']}]){
  assert.throws(()=>validateSettingValues({print_profiles:JSON.stringify({receipt:{print_template:JSON.stringify(forbidden)}})},'owner'));
 }
 assert.throws(()=>validateSettingValues({print_logo:'data:image/png;base64,AAAA'},'owner'));
 const custom=parsePrintSettings(validateSettingValues({print_paper:'custom',print_page_width:'160',print_page_height:'240',print_orientation:'landscape',print_margin_left:'18',print_margin_top:'4'},'owner'));
 assert.match(documentPrintCss(custom),/size:240mm 160mm;margin:4mm 10mm 10mm 18mm/);
});
