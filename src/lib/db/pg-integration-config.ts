/** Pure selection is safe in Next Proxy. Database activation and privileges are
 * verified separately on the server; configuration alone cannot adopt a copy. */
export function postgresIntegration(environment:Readonly<Record<string,string|undefined>>=process.env){
 if(environment.REPAID_PG_INTEGRATION!=='1'){
  if(environment.REPAID_DATABASE_ENGINE!=null&&environment.REPAID_DATABASE_ENGINE!=='postgres')throw Error('Only PostgreSQL is supported');
  let url:URL,origin:URL;try{url=new URL(environment.REPAID_PG_URL??'');origin=new URL(environment.APP_ORIGIN??'');}catch{throw Error('Explicit PostgreSQL runtime configuration required');}
  const plain=environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT==='1';
  const managedConnection=['postgres:','postgresql:'].includes(url.protocol)&&!!url.hostname&&!!url.password&&!url.search&&!url.hash
   &&/^\/repaid_(?:live|opening)_[a-f0-9]{24}$/.test(url.pathname)&&/^repaid_web_[a-f0-9]{24}$/.test(url.username)&&environment.REPAID_PG_SCHEMA==='repaid';
  const secureOrigin=origin.protocol==='https:'&&origin.origin===environment.APP_ORIGIN&&!origin.username&&!origin.password&&environment.REPAID_COOKIE_SECURE!=='0';
  if(environment.REPAID_PG_INTEGRATION!=null&&environment.REPAID_PG_INTEGRATION!=='0'
   ||environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT!=null&&!['0','1'].includes(environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT)
   ||!managedConnection||!secureOrigin||plain&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname)
   ||!/^[a-f0-9]{64}$/i.test(environment.REPAID_ENCRYPTION_KEY??''))throw Error('Managed PostgreSQL web role, namespace, secure origin and original application key required');
  return {connectionString:url.toString(),schema:'repaid',integrationOnly:false,allowLocalPlaintext:plain,caFile:environment.REPAID_PG_CA_FILE};
 }
 if(environment.REPAID_DATABASE_ENGINE!=='postgres')throw Error('PostgreSQL integration requires the configured database engine');
 let url:URL,origin:URL;try{url=new URL(environment.REPAID_PG_URL??'');origin=new URL(environment.APP_ORIGIN??'');}catch{throw Error('Invalid isolated PostgreSQL integration configuration');}
 const schema=environment.REPAID_PG_SCHEMA??'',match=/^repaid_integration_([a-f0-9]{24})$/.exec(schema);
 if(!match||url.pathname!=='/repaid_phase01_'+match[1]||!['postgres:','postgresql:'].includes(url.protocol)||url.search||url.hash||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!['127.0.0.1','localhost','[::1]'].includes(origin.hostname)||!['http:','https:'].includes(origin.protocol)||origin.pathname!=='/'||origin.username||origin.password||origin.search||origin.hash)throw Error('Isolated loopback PostgreSQL database, matching integration schema and origin required');
 return {connectionString:url.toString(),schema,integrationOnly:true,allowLocalPlaintext:true,caFile:undefined};
}
export function postgresIntegrationRoute(path:string,method='GET'){
 if(path==='/api/live')return method==='GET';
 if(path==='/api/auth/totp')return method==='GET'||method==='POST';
 if(path==='/api/notifications/push')return ['GET','HEAD','POST'].includes(method);
 if(path==='/notification-worker.js')return ['GET','HEAD'].includes(method);
 if(path==='/api/returns')return ['GET','HEAD','POST'].includes(method);
 if(path==='/returns')return ['GET','HEAD'].includes(method);
 if(path==='/api/backup')return ['GET','HEAD','POST'].includes(method);
 if(path==='/settings')return ['GET','HEAD'].includes(method);
 if(path==='/api/service-credits')return ['GET','HEAD','POST'].includes(method);
 if(path==='/returns/services')return ['GET','HEAD'].includes(method);
 if(path==='/api/repairs/transfers')return ['GET','HEAD','POST','PATCH'].includes(method);
 if(path==='/api/repairs/branch-referrals')return ['POST','PATCH'].includes(method);
 if(path==='/'||path==='/dashboard')return ['GET','HEAD'].includes(method);
 if(path==='/api/sales')return ['GET','HEAD','POST'].includes(method);
 if(path==='/pos')return ['GET','HEAD'].includes(method);
 if(path==='/api/repairs/bulk')return method==='POST';
 if(['/repairs/new','/repairs/bulk','/repairs/quick'].includes(path)||/^\/repairs\/[1-9][0-9]*\/receipt$/.test(path)||/^\/repairs\/group-receipt\/[A-Za-z0-9_-]{1,80}$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/repairs\/[1-9][0-9]*\/journey$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/repairs\/[1-9][0-9]*\/(?:invoice|settle)$/.test(path))return method==='POST';
 if(/^\/api\/repairs\/[1-9][0-9]*\/handoff$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/track/estimate'||/^\/api\/repairs\/[1-9][0-9]*\/estimate$/.test(path))return method==='POST';
 if(path==='/estimates'||/^\/estimates\/[1-9][0-9]*$/.test(path)||/^\/api\/estimates\/[1-9][0-9]*\/document$/.test(path)||/^\/track\/(?:estimate\/)?[a-f0-9]{32}(?:[a-f0-9]{32})?$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/repairs\/[1-9][0-9]*\/items(?:\/[1-9][0-9]*\/remove)?$/.test(path))return method==='POST';
 if(/^\/api\/repairs\/[1-9][0-9]*\/attachments$/.test(path))return method==='POST';
 if(path==='/track')return ['GET','HEAD'].includes(method);
 if(/^\/api\/repairs\/[1-9][0-9]*\/postal$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/track/verify'||path==='/api/track/delivery'||/^\/api\/repairs\/[1-9][0-9]*\/delivery-request$/.test(path))return method==='POST';
 if(path==='/payroll'||path==='/payroll/corrections')return ['GET','HEAD'].includes(method);
 if(path==='/api/payroll'||path==='/api/commission-corrections')return ['GET','HEAD','POST'].includes(method);
 if(path==='/report-builder')return ['GET','HEAD'].includes(method);
 if(path==='/api/report-builder')return ['GET','HEAD','POST','PUT','DELETE'].includes(method);
 if(path==='/api/track/message')return method==='POST';
 if(path==='/communication'||path==='/outbox')return ['GET','HEAD'].includes(method);
 if(path==='/api/message-templates')return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/message-templates\/[1-9][0-9]*$/.test(path))return method==='PATCH';
 if(path==='/api/messages/send')return method==='POST';
 if(path==='/api/messages/dispatch')return ['GET','HEAD','PATCH'].includes(method);
 if(path==='/api/sms/account')return ['GET','HEAD'].includes(method);
 if(['/daily-report','/staff-reports'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/api/daily-reports')return ['GET','HEAD','POST'].includes(method);
 if(/^\/customers\/[1-9][0-9]*\/statement$/.test(path))return ['GET','HEAD'].includes(method);
 if(path==='/serials')return ['GET','HEAD'].includes(method);
 if(path==='/api/serials')return ['GET','HEAD','POST','PATCH'].includes(method);
 if(path==='/finance')return ['GET','HEAD'].includes(method);
 if(path==='/sales'||/^\/sales\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(['/reports','/reports/vat','/reports/iran','/api/reports/iran'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/inventory-tools')return ['GET','HEAD'].includes(method);
 if(path==='/api/inventory/excel')return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/inventory/tools')return method==='POST';
 if(path==='/api/settings')return method==='POST';
 if(path==='/api/settings/flags')return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/settings/panel-access')return ['GET','HEAD','POST'].includes(method);
 if(['/invoices','/invoices/new'].includes(path)||/^\/invoices\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/sales\/[1-9][0-9]*$/.test(path)||/^\/api\/repairs\/[1-9][0-9]*\/invoice-preview$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/invoices\/[1-9][0-9]*\/edit$/.test(path))return method==='POST';
 if(path==='/api/invoices'&&method==='PATCH')return true;
 if(/^\/api\/files\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/repairs\/[1-9][0-9]*\/reveal-security$/.test(path))return method==='POST';
 if(path==='/suppliers'||/^\/suppliers\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/suppliers\/[1-9][0-9]*\/purchase-list$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/suppliers\/[1-9][0-9]*\/purchase-list\/excel$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/suppliers\/[1-9][0-9]*\/purchase-list\/convert$/.test(path))return method==='POST';
 if(/^\/api\/suppliers\/purchase-list\/[1-9][0-9]*$/.test(path))return ['PATCH','DELETE'].includes(method);
 if(['/finance/accounting','/installments','/payments/credit'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/repairs/board')return ['GET','HEAD'].includes(method);
 if(path==='/team')return ['GET','HEAD'].includes(method);
 if(['/audit','/labels','/calendar'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/tariffs')return ['GET','HEAD'].includes(method);
 if(['/api/intake-questions','/api/repair-templates','/api/services'].includes(path))return ['GET','HEAD','POST','PATCH','DELETE'].includes(method);
 if(path==='/api/repair-tariffs')return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/repair-tariffs\/[1-9][0-9]*$/.test(path))return ['PATCH','DELETE'].includes(method);
 if(['/expenses','/expenses/new','/bank','/checks','/payments','/payments/new','/suppliers/new'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/api/users')return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/users\/[1-9][0-9]*$/.test(path))return method==='PATCH';
 if(path==='/api/team/permissions')return ['GET','HEAD','PUT'].includes(method);
 if(path==='/api/health/ready'||path==='/api/system/database')return ['GET','HEAD'].includes(method);
 if(path==='/api/invoices/config'||path==='/purchase-orders'||path==='/purchase-orders/new'||/^\/purchase-orders\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(path==='/api/parts')return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/parts\/[1-9][0-9]*\/stock$/.test(path))return method==='POST';
 if(path==='/parts/new'||/^\/parts\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(['/api/search','/api/parts/search','/api/parts/price','/api/barcode','/api/qr','/parts'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/workspace'||path==='/warranty'||path==='/api/customers/lookup')return ['GET','HEAD'].includes(method);
 if(path==='/api/workspace')return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/warranties')return ['GET','HEAD','POST','PATCH','DELETE'].includes(method);
 if(path==='/api/warranties/claims')return ['POST','PATCH','DELETE'].includes(method);
 if(path==='/api/customers/merge'||path==='/api/notifications/deliveries')return method==='POST';
 if(/^\/api\/devices\/[1-9][0-9]*$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/device-types')return ['GET','HEAD','PUT'].includes(method);
 if(path==='/settings/device-types')return ['GET','HEAD'].includes(method);
 if(/^\/fonts\/vazirmatn\/33\.003\/(Vazirmatn-(Regular|Bold)\.woff2|OFL\.txt)$/.test(path))return ['GET','HEAD'].includes(method);
 if(path.startsWith('/_next/')||/^\/(favicon|icon)/.test(path))return ['GET','HEAD'].includes(method);
 if(path==='/login'||path==='/api/auth/login'||path==='/api/auth/logout'||path==='/api/auth/change-password'||path==='/api/customers')return ['GET','HEAD','POST'].includes(method);
 if(['/api/accounting','/api/bank','/api/expenses','/api/checks','/api/invoices','/api/payments','/api/installments','/api/purchase-orders','/api/customer-credit'].includes(path))return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/purchase-orders\/[1-9][0-9]*$/.test(path))return method==='POST';
 if(/^\/api\/purchase-orders\/[1-9][0-9]*\/preview$/.test(path))return ['GET','HEAD'].includes(method);
 if(path==='/api/payments/refund'||/^\/api\/invoices\/[1-9][0-9]*\/(?:confirm|cancel|payments)$/.test(path))return method==='POST';
 if(['/api/devices','/api/suppliers'].includes(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/notifications')return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/branches')return ['GET','HEAD','POST','PATCH'].includes(method);
 if(path==='/complaints')return ['GET','HEAD'].includes(method);
 if(['/api/appointments','/api/complaints'].includes(path))return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/(?:appointments|complaints)\/[1-9][0-9]*$/.test(path))return method==='PATCH';
 if(/^\/api\/appointments\/[1-9][0-9]*\/convert$/.test(path))return method==='POST';
 if(/^\/api\/repairs\/[1-9][0-9]*\/(diagnosis|checklist|status|qc|start)$/.test(path))return method==='POST';
 if(/^\/api\/repairs\/[1-9][0-9]*\/time$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/repairs')return ['GET','HEAD','POST'].includes(method);
 if(['/api/repairs/workflow','/api/repairs/assignment','/api/repairs/queue','/api/repairs/available','/api/repairs/technicians'].includes(path))return ['GET','HEAD'].includes(method);
 if(['/api/repairs/assign','/api/repairs/claim'].includes(path))return method==='POST';
 if(path==='/api/settings/repair-workflow'||/^\/api\/repairs\/[1-9][0-9]*\/notes$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(['/repairs/assignment','/repairs/branch-referrals','/repairs/queue','/settings/repair-workflow'].includes(path))return ['GET','HEAD'].includes(method);
 if(path==='/repairs/completed'||path==='/repairs'||/^\/repairs\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(['/api/devices/check','/api/devices/service-reminders'].includes(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/devices/blacklist')return ['GET','HEAD','DELETE'].includes(method);
 if(path==='/chat')return ['GET','HEAD'].includes(method);
 if(['/api/chat/conversations','/api/chat/users','/api/chat/events','/api/chat/search','/api/chat/summary'].includes(path))return ['GET','HEAD'].includes(method)||(path==='/api/chat/conversations'&&method==='POST');
 if(/^\/api\/chat\/conversations\/[1-9][0-9]*(?:\/messages)?$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(/^\/api\/chat\/messages\/[1-9][0-9]*$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/api/chat/upload')return method==='POST';
 if(/^\/api\/chat\/attachments\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/customers\/[1-9][0-9]*$/.test(path))return ['GET','HEAD','POST'].includes(method);
 if(path==='/devices'||path==='/devices/new'||/^\/devices\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 if(/^\/api\/invoices\/[1-9][0-9]*$/.test(path))return ['GET','HEAD'].includes(method);
 return ['GET','HEAD'].includes(method)&&(path==='/'||path==='/customers'||path==='/customers/new'||path==='/api/health'||/^\/(?:api\/)?customers\/[1-9][0-9]*$/.test(path));
}
