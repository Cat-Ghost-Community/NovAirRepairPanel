async function main(){
 const unit=process.argv[2];
 if(!/^repaid-(?:backup|backup-check|backup-retention|pitr-check|pitr-backup)\.service$/.test(unit??''))throw Error('Invalid backup alert unit');
 const event={event:'repaid_backup_failed',unit,time:new Date().toISOString()};
 console.error(JSON.stringify(event));
 const endpoint=process.env.REPAID_BACKUP_ALERT_URL;
 if(!endpoint)return;
 const url=new URL(endpoint);
 if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error('Backup alert requires a private HTTPS webhook URL');
 const token=process.env.REPAID_BACKUP_ALERT_TOKEN;
 const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(event)});
 if(!response.ok)throw Error('Backup alert service rejected delivery');
 await response.body?.cancel();
}
main().catch(()=>{console.error('Repaid backup alert delivery failed');process.exitCode=1;});
