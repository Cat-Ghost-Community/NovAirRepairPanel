export {};
async function main(){
// Run on the target persistent volume before exposing the service.
const email = process.env.REPAID_OWNER_EMAIL?.trim().toLowerCase();
const password = process.env.REPAID_OWNER_PASSWORD;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  || !password || password.length < 12 || password.length > 1024) {
  throw new Error("Set REPAID_OWNER_EMAIL and REPAID_OWNER_PASSWORD (12–1024 characters) through your secret manager.");
}
if (!/^[a-f0-9]{64}$/i.test(process.env.REPAID_ENCRYPTION_KEY ?? "")) {
  throw new Error("Set REPAID_ENCRYPTION_KEY to 64 random hexadecimal characters and preserve it separately from backups.");
}
{
 const {createPostgresDatabase}=await import('../src/lib/db/postgres'),{bootstrapPostgresOwner,postgresOwnerInput}=await import('../src/lib/db/pg-bootstrap');
 const connectionString=process.env.REPAID_PG_URL,schema=process.env.REPAID_PG_SCHEMA;
 if(!connectionString||!schema||process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT!=null&&!['0','1'].includes(process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT))throw Error('Explicit PostgreSQL installation connection, schema and TLS settings required');
 const owner=postgresOwnerInput({email,password,name:process.env.REPAID_OWNER_NAME}),db=createPostgresDatabase({connectionString,allowLocalPlaintext:process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT==='1',caFile:process.env.REPAID_PG_CA_FILE,statementTimeoutMs:300000});
 try{await bootstrapPostgresOwner(db,schema,owner);console.log('Production PostgreSQL owner initialized. No demonstration business records installed.');}finally{await db.close();}
 return;
}

}
void main().catch(()=>{console.error('Production PostgreSQL bootstrap rejected; existing accounts and data were not replaced.');process.exitCode=1;});
