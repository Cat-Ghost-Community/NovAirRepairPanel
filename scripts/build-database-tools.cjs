const {build}=require('esbuild'),fs=require('node:fs'),path=require('node:path');
const entryPoints={deployment:'scripts/deployment-operations.ts','migrate-postgres':'scripts/migrate-postgres.ts','linux-recovery':'scripts/linux-postgres-recovery.ts','postgres-recovery-worker':'scripts/postgres-recovery-worker.ts','postgres-promotion':'scripts/postgres-promotion.ts','postgres-sms-worker':'scripts/postgres-sms-worker.ts'};
async function main(){
 const outdir=path.resolve('.database-tools');
 if(fs.existsSync(outdir)&&fs.lstatSync(outdir).isSymbolicLink())throw Error('Database tool output cannot be a symlink');
 await build({entryPoints,outdir,outExtension:{'.js':'.cjs'},platform:'node',target:'node24',format:'cjs',bundle:true,external:['pg-native'],tsconfig:'tsconfig.json',logLevel:'warning'});
 const current=new Set(Object.keys(entryPoints).map(name=>name+'.cjs'));
 // A successful rebuild must not ship previously generated administration tools.
 for(const file of fs.readdirSync(outdir,{withFileTypes:true}))if(file.isFile()&&file.name.endsWith('.cjs')&&!current.has(file.name))fs.unlinkSync(path.join(outdir,file.name));
}
main().catch(()=>{console.error('Database operations tool build failed');process.exitCode=1;});
