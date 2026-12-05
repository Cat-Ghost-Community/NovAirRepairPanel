import {it} from 'node:test';
import assert from 'node:assert/strict';
import {NextRequest} from 'next/server';
import {postgresIntegration,postgresIntegrationRoute} from '../src/lib/db/pg-integration-config';
import {readRequestJson} from '../src/lib/request-json';
import {ROLE_PERMISSIONS} from '../src/lib/auth-roles';
import {hasPageAccess,hasSidebarAccess,panelApiSection,preferredPanelRoute,sectionMarker,sectionViewGrants} from '../src/lib/page-permissions';
import {readSectionPolicy,resolveSectionRules} from '../src/lib/panel-access-policy';

it('panel rules distinguish navigation, section access and ordinary capabilities',()=>{
 const receptionist=ROLE_PERMISSIONS.reception;
 const hidden=[...receptionist,sectionMarker('/customers','hide')];
 assert.equal(hasSidebarAccess(hidden,'/customers'),false);
 assert.equal(hasPageAccess(hidden,'/customers/4'),true);
 assert.equal(preferredPanelRoute(hidden,'/customers'),'/dashboard');
 const blocked=[...receptionist,sectionMarker('/repairs','block')];
 assert.equal(hasPageAccess(blocked,'/repairs/4'),false);
 assert.equal(hasPageAccess(blocked,'/repairs/new'),false);
 assert.equal(hasPageAccess(blocked,'/repairs/board'),true);
 assert.equal(panelApiSection('/api/repairs/assign'),'/repairs/assignment');
 assert.equal(panelApiSection('/api/repairs/4/time'),'/repairs');
 assert.deepEqual(sectionViewGrants('/repairs/branch-referrals'),[]);
 assert.deepEqual(sectionViewGrants('/suppliers'),['suppliers.view']);
 assert.deepEqual(readSectionPolicy('{"version":3,"rules":{"/retired":"block","/customers":"hide"}}'),{version:3,rules:{'/customers':'hide'}});
 const competing=[{'/customers':'allow','/devices':'hide'},{'/customers':'block','/devices':'allow'}] as const;
 assert.deepEqual(resolveSectionRules([...competing],{}),[
  {section:'/customers',decision:'block',grantView:false},
  {section:'/devices',decision:'allow',grantView:true},
 ]);
 assert.deepEqual(resolveSectionRules([...competing],{'/customers':'hide','/devices':'hide'}),[
  {section:'/customers',decision:'hide',grantView:false},
  {section:'/devices',decision:'hide',grantView:true},
 ]);
});
it('matches page permissions to the finance, staff review and intake boundaries',()=>{
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.accountant,'/calendar'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.reception,'/calendar'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.repair_manager,'/payroll'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.manager,'/payroll'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.manager,'/staff-reports'),true);
 assert.equal(hasPageAccess([...ROLE_PERMISSIONS.manager,'!daily_reports.review'],'/staff-reports'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.repair_manager,'/staff-reports'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.reception,'/repairs/new'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.technician,'/repairs/new'),false);
 for(const perms of Object.values(ROLE_PERMISSIONS))assert.equal(hasPageAccess(perms,'/dashboard'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.technician,'/workspace'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.technician,'/repairs/queue'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.reception,'/repairs/queue'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.repair_manager,'/dashboard'),true);
 assert.equal(hasPageAccess([...ROLE_PERMISSIONS.repair_manager,'!dashboard.view'],'/dashboard'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.inventory,'/labels'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.inventory,'/reports/iran'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.accountant,'/reports/iran'),true);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.technician,'/outbox'),false);
 assert.equal(hasPageAccess(ROLE_PERMISSIONS.reception,'/outbox'),true);
 assert.equal(postgresIntegrationRoute('/appointments'),false);
});
it('admits native staff administration and financial pages with exact supported methods',()=>{
 for(const path of ['/team','/bank','/checks','/expenses','/expenses/new','/payments','/payments/new','/suppliers/new']){for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(path,method),true);for(const method of ['POST','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false);}
 assert.equal(postgresIntegrationRoute('/api/users','POST'),true);assert.equal(postgresIntegrationRoute('/api/users/1','PATCH'),true);assert.equal(postgresIntegrationRoute('/api/users/0','PATCH'),false);assert.equal(postgresIntegrationRoute('/api/team/permissions','PUT'),true);assert.equal(postgresIntegrationRoute('/api/team/permissions','DELETE'),false);
});
const suffix='a'.repeat(24),configuration={REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_INTEGRATION:'1',REPAID_PG_URL:'postgresql://test:private@127.0.0.1/repaid_phase01_'+suffix,REPAID_PG_SCHEMA:'repaid_integration_'+suffix,APP_ORIGIN:'http://127.0.0.1:3044'};
it('selects a managed production runtime without weakening the separate isolated acceptance boundary',()=>{
 const production={REPAID_DATABASE_ENGINE:'postgres',REPAID_PG_URL:'postgresql://repaid_web_'+suffix+':private@127.0.0.1:55433/repaid_live_'+suffix,REPAID_PG_SCHEMA:'repaid',REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'1',APP_ORIGIN:'https://panel.fixture.invalid',REPAID_ENCRYPTION_KEY:'a'.repeat(64)};
 assert.equal(postgresIntegration(production)?.integrationOnly,false);assert.equal(postgresIntegration({...production,REPAID_PG_URL:production.REPAID_PG_URL.replace('repaid_live_','repaid_opening_')})?.integrationOnly,false);
 for(const changed of [{REPAID_PG_URL:production.REPAID_PG_URL+'?sslmode=disable'},{REPAID_PG_URL:production.REPAID_PG_URL+'#ignored'},{REPAID_PG_URL:production.REPAID_PG_URL.replace('127.0.0.1','remote.invalid')},{REPAID_PG_URL:production.REPAID_PG_URL.replace('repaid_web_','repaid_migrator_')},{REPAID_PG_SCHEMA:'public'},{APP_ORIGIN:'http://panel.fixture.invalid'},{REPAID_ENCRYPTION_KEY:''},{REPAID_COOKIE_SECURE:'0'},{REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'yes'},{REPAID_PG_INTEGRATION:'yes'}])assert.throws(()=>postgresIntegration({...production,...changed}),/Managed PostgreSQL/);
 assert.equal(postgresIntegration({...production,REPAID_PG_URL:production.REPAID_PG_URL.replace('127.0.0.1','remote.invalid'),REPAID_PG_ALLOW_LOCAL_PLAINTEXT:'0'})?.allowLocalPlaintext,false);
});
it('admits the personal-workspace home and native VAT report as read-only page routes',()=>{
 for(const path of ['/','/dashboard','/reports/vat','/reports/iran','/api/reports/iran']){for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(path,method),true);for(const method of ['POST','PATCH','PUT','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false);}
});
it('requires native configuration in both runtime boundaries',()=>{assert.throws(()=>postgresIntegration({REPAID_DATABASE_ENGINE:'postgres'}),/Explicit PostgreSQL/);assert.ok(postgresIntegration(configuration));assert.throws(()=>postgresIntegration({...configuration,REPAID_DATABASE_ENGINE:'unsupported'}),/configured database engine/);});
it('rejects production/shared databases, remote hosts and mismatched namespaces in the integration gate',()=>{for(const changed of [{REPAID_PG_URL:'postgresql://test:private@127.0.0.1/production'},{REPAID_PG_URL:'postgresql://test:private@example.invalid/repaid_phase01_'+suffix},{REPAID_PG_SCHEMA:'repaid'},{REPAID_PG_SCHEMA:'repaid_integration_'+'b'.repeat(24)},{APP_ORIGIN:'https://customer.example.com'}])assert.throws(()=>postgresIntegration({...configuration,...changed}),/isolated|Isolated/);});
it('does not disclose credentials from invalid integration URL errors',()=>{const secret='not-a-valid-url-private-password';assert.throws(()=>postgresIntegration({...configuration,REPAID_PG_URL:secret}),error=>error instanceof Error&&!error.message.includes(secret));});
it('exposes native appointment/complaint workflows and repair intake/read without enabling unfinished financial mutations',()=>{
 for(const route of ['/staff-reports','/complaints','/repairs','/repairs/12','/api/appointments','/api/complaints','/api/repairs'])assert.equal(postgresIntegrationRoute(route),true,route);
 for(const route of ['/api/appointments','/api/complaints','/api/repairs','/api/appointments/12/convert'])assert.equal(postgresIntegrationRoute(route,'POST'),true,route);
 for(const route of ['/api/appointments/12','/api/complaints/12'])assert.equal(postgresIntegrationRoute(route,'PATCH'),true,route);
 for(const route of ['/api/repairs/12/parts','/api/repairs/12/cancel','/repairs/new'])assert.equal(postgresIntegrationRoute(route,'POST'),false,route);
 assert.equal(postgresIntegrationRoute('/api/repairs/12/settle','POST'),true);
});
it('admits controlled repair assignment and notes without exposing unfinished settings or financial operations',()=>{
 for(const route of ['/repairs/assignment','/repairs/queue','/settings/repair-workflow','/api/repairs/workflow','/api/repairs/assignment','/api/repairs/queue','/api/repairs/available','/api/repairs/technicians','/api/settings/repair-workflow','/api/repairs/12/notes'])assert.equal(postgresIntegrationRoute(route),true,route);
 for(const route of ['/api/repairs/assign','/api/repairs/claim','/api/settings/repair-workflow','/api/repairs/12/notes'])assert.equal(postgresIntegrationRoute(route,'POST'),true,route);
 for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute('/settings',method),true,'/settings '+method);for(const method of ['POST','PATCH','DELETE'])assert.equal(postgresIntegrationRoute('/settings',method),false,'/settings '+method);
 for(const method of ['GET','HEAD','POST','PATCH'])assert.equal(postgresIntegrationRoute('/api/repairs/transfers',method),true);
 for(const method of ['PUT','DELETE'])assert.equal(postgresIntegrationRoute('/api/repairs/transfers',method),false);
 for(const method of ['GET','PATCH','DELETE'])assert.equal(postgresIntegrationRoute('/api/settings',method),false);
 for(const route of ['/api/repairs/assign','/api/repairs/claim'])assert.equal(postgresIntegrationRoute(route,'GET'),false,route);
 for(const route of ['/api/settings/repair-workflow','/api/repairs/12/notes'])for(const method of ['PATCH','DELETE'])assert.equal(postgresIntegrationRoute(route,method),false,route+' '+method);
});
it('admits native internal chat and device control handlers without widening unimplemented HTTP methods',()=>{
 for(const route of ['/chat','/api/chat/users','/api/chat/search','/api/chat/summary','/api/chat/events','/api/chat/conversations/4/messages','/api/chat/messages/4','/api/chat/attachments/4','/api/devices/check','/api/devices/blacklist','/api/devices/service-reminders'])assert.equal(postgresIntegrationRoute(route),true,route);
 for(const route of ['/api/chat/conversations','/api/chat/conversations/4','/api/chat/conversations/4/messages','/api/chat/messages/4','/api/chat/upload','/api/devices/check','/api/devices/service-reminders'])assert.equal(postgresIntegrationRoute(route,'POST'),true,route);
 assert.equal(postgresIntegrationRoute('/api/devices/blacklist','DELETE'),true);
 for(const [route,method]of [['/api/chat/messages/4','DELETE'],['/api/chat/attachments/4','POST'],['/api/devices/blacklist','POST'],['/chat','POST'],['/api/chat/conversations/0','POST'],['/api/chat/customer','POST']])assert.equal(postgresIntegrationRoute(route,method),false,route);
});
it('only admits implemented routes and mutation methods without compatibility execution',()=>{for(const route of ['/customers','/customers/new','/customers/15','/api/customers/15','/api/health','/api/accounting','/api/invoices'])assert.equal(postgresIntegrationRoute(route),true);for(const route of ['/api/customers','/api/customers/15','/api/devices','/api/suppliers','/api/notifications','/api/branches','/api/invoices','/api/payments','/api/expenses','/api/checks','/api/bank','/api/installments','/api/customer-credit','/api/invoices/15/confirm','/api/purchase-orders','/api/purchase-orders/15','/api/payroll'])assert.equal(postgresIntegrationRoute(route,'POST'),true);for(const route of ['/api/invoices/15','/api/customers/import'])assert.equal(postgresIntegrationRoute(route,'POST'),false);assert.equal(postgresIntegrationRoute('/customers','POST'),false);});
it('parses same-origin bounded JSON without needing a database or session lookup',async()=>{const request=new NextRequest('http://127.0.0.1:3044/api/customers',{method:'POST',headers:{Origin:'http://127.0.0.1:3044','Content-Type':'application/json'},body:'{"first_name":"آزمون"}'});const previous=process.env.APP_ORIGIN;process.env.APP_ORIGIN='http://127.0.0.1:3044';try{assert.deepEqual(await readRequestJson(request),{first_name:'آزمون'});}finally{if(previous==null)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=previous;}});
it('retains CSRF, object-shape and actual-stream size enforcement',async()=>{const previous=process.env.APP_ORIGIN;process.env.APP_ORIGIN='http://127.0.0.1:3044';try{for(const [origin,body,status] of [['https://foreign.invalid','{}',403],['http://127.0.0.1:3044','[]',400],['http://127.0.0.1:3044','{"notes":"'+'a'.repeat(1024*1024)+'"}',413]] as const){const req=new NextRequest('http://127.0.0.1:3044/api/customers',{method:'POST',headers:{Origin:origin},body});await assert.rejects(()=>readRequestJson(req),error=>(error as {status:number}).status===status);}}finally{if(previous==null)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=previous;}});

it('admits only implemented technical work methods and retains financial, invalid-id and unsupported-method fences',()=>{
 for(const action of ['start','status','diagnosis','checklist','qc']){const route='/api/repairs/12/'+action;assert.equal(postgresIntegrationRoute(route,'POST'),true);for(const method of ['GET','HEAD','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(route,method),false);}
 for(const method of ['GET','HEAD','POST'])assert.equal(postgresIntegrationRoute('/api/repairs/12/time',method),true);
 for(const route of ['/api/repairs/0/start','/api/repairs/12/cancel','/api/repairs/12/deliver'])assert.equal(postgresIntegrationRoute(route,'POST'),false);
 assert.equal(postgresIntegrationRoute('/api/repairs/12/items','POST'),true);
 for(const method of ['PATCH','DELETE'])assert.equal(postgresIntegrationRoute('/api/repairs/12/time',method),false);
});

it('admits native warranty, private workspace and connected profile commands while retaining unported fences',()=>{
 for(const route of ['/warranty','/workspace','/api/warranties','/api/workspace','/api/customers/lookup','/api/devices/12'])assert.equal(postgresIntegrationRoute(route),true,route);
 for(const route of ['/api/warranties','/api/warranties/claims','/api/workspace','/api/customers/merge','/api/devices/12','/api/notifications/deliveries'])assert.equal(postgresIntegrationRoute(route,'POST'),true,route);
 for(const route of ['/api/warranties','/api/warranties/claims'])for(const method of ['PATCH','DELETE'])assert.equal(postgresIntegrationRoute(route,method),true,route);
 for(const [route,method]of [['/warranty','POST'],['/workspace','POST'],['/api/workspace','DELETE'],['/api/warranties/claims','GET'],['/api/devices/0','POST'],['/api/customers/lookup','POST'],['/api/invoices','DELETE'],['/api/payroll','DELETE']])assert.equal(postgresIntegrationRoute(route,method),false,route);
});

it('admits native inventory/search/print reads without enabling unported inventory mutations',()=>{
 for(const route of ['/parts','/api/parts/search','/api/parts/price','/api/search','/api/barcode','/api/qr']){
  for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(route,method),true,route);
  for(const method of ['POST','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(route,method),false,route);
 }
 assert.equal(postgresIntegrationRoute('/parts/new'),true);assert.equal(postgresIntegrationRoute('/parts/1'),true);
 assert.equal(postgresIntegrationRoute('/api/parts','POST'),true);assert.equal(postgresIntegrationRoute('/api/parts/1/stock','POST'),true);
 for(const method of ['GET','HEAD','PATCH','DELETE'])assert.equal(postgresIntegrationRoute('/api/parts/1/stock',method),false);
 assert.equal(postgresIntegrationRoute('/api/parts/0/stock','POST'),false);
});
it('admits native purchasing pages and financial form configuration only for reads',()=>{
 for(const path of ['/purchase-orders','/purchase-orders/new','/purchase-orders/1','/api/invoices/config']){
  for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(path,method),true,path);
  for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false,path);
 }
 assert.equal(postgresIntegrationRoute('/purchase-orders/0'),false);
 assert.equal(postgresIntegrationRoute('/purchase-orders/invalid'),false);
});
it('admits native infrastructure probes only for reads without opening other system handlers',()=>{
 for(const path of ['/api/health/ready','/api/system/database']){
  for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(path,method),true,path);
  for(const method of ['POST','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false,path);
 }
 assert.equal(postgresIntegrationRoute('/api/backup'),true);
});

it('admits native service corrections and durable recovery requests with exact supported methods',()=>{
 for(const path of ['/api/service-credits','/api/backup','/api/returns']){for(const method of ['GET','HEAD','POST'])assert.equal(postgresIntegrationRoute(path,method),true,path+' '+method);for(const method of ['PATCH','PUT','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false,path+' '+method);}
 for(const path of ['/settings','/returns/services','/returns']){for(const method of ['GET','HEAD'])assert.equal(postgresIntegrationRoute(path,method),true);for(const method of ['POST','PATCH','DELETE'])assert.equal(postgresIntegrationRoute(path,method),false);}
});
