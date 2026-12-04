import fs from 'node:fs';
async function main(){
 const [action,...args]=process.argv.slice(2);
 if(action==='bootstrap'){
  const chunks:Buffer[]=[];let length=0;const chunk=Buffer.alloc(1024);for(;;){const size=fs.readSync(0,chunk,0,chunk.length,null);if(!size)break;length+=size;if(length>16384)throw Error('Owner input too large');chunks.push(Buffer.from(chunk.subarray(0,size)));}
  const fields=Buffer.concat(chunks).toString('utf8').split('\0'),[email,password,name,end]=fields;if(fields.length!==4||end!==''||!email||!password||!name)throw Error('Explicit owner credentials required');
  process.env.REPAID_OWNER_EMAIL=email;process.env.REPAID_OWNER_PASSWORD=password;process.env.REPAID_OWNER_NAME=name;
  await import('./bootstrap');return undefined;
 }
 const {postgresDeploymentOperation}=await import('./postgres-deployment');return postgresDeploymentOperation(action,args);
}
main().then(result=>{if(result!==undefined)console.log(JSON.stringify(result));}).catch(async error=>{
 const {PostgresMigrationRequired}=await import('../src/lib/db/pg-migrations');
 if(error instanceof PostgresMigrationRequired)console.error(error.message);
 else console.error('PostgreSQL deployment operation rejected; source data and private custody retained.');
 process.exitCode=1;
});
