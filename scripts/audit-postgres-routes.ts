import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {postgresIntegrationRoute} from '../src/lib/db/pg-integration-config';

/** Static entry-point inventory only. Admission does not prove native database
 * behavior; native integration and Linux acceptance are separate requirements. */
export function inventoryPostgresRoutes(){
 const root=path.resolve('src/app'),handlers:{route:string;method:string;file:string;admitted:boolean}[]=[],pages:{route:string;file:string;admitted:boolean}[]=[];
 for(const relative of fs.readdirSync(root,{recursive:true}).filter((name):name is string=>typeof name==='string').sort()){
  const file=relative.replace(/\\/g,'/');if(!/(?:^|\/)(?:route\.ts|page\.tsx)$/.test(file))continue;
  const route='/'+file.split('/').slice(0,-1).filter(piece=>!/^\(.+\)$/.test(piece)).join('/'),actual=route.replace(/\[([^\]]+)\]/g,(_,name:string)=>/token/i.test(name)?'a'.repeat(64):'1');
  if(file.endsWith('page.tsx')){pages.push({route,file:'src/app/'+file,admitted:postgresIntegrationRoute(actual,'GET')});continue;}
  const source=ts.createSourceFile(file,fs.readFileSync(path.join(root,relative),'utf8'),ts.ScriptTarget.Latest,true),methods=new Set<string>();
  for(const node of source.statements){
   if(ts.isFunctionDeclaration(node)&&node.name&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))methods.add(node.name.text);
   if(ts.isVariableStatement(node)&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))for(const declaration of node.declarationList.declarations)if(ts.isIdentifier(declaration.name))methods.add(declaration.name.text);
   if(ts.isExportDeclaration(node)&&node.exportClause&&ts.isNamedExports(node.exportClause))for(const declaration of node.exportClause.elements)methods.add(declaration.name.text);
  }
  for(const method of [...methods].filter(name=>['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(name)).sort())handlers.push({route,method,file:'src/app/'+file,admitted:postgresIntegrationRoute(actual,method)});
 }
 const counts={admitted_handlers:handlers.filter(h=>h.admitted).length,blocked_handlers:handlers.filter(h=>!h.admitted).length,admitted_pages:pages.filter(p=>p.admitted).length,blocked_pages:pages.filter(p=>!p.admitted).length};
 return {counts,handlers,pages};
}
function main(){
 const args=process.argv.slice(2);if(args.some(arg=>!['--json','--require-complete'].includes(arg)))throw Error('Unknown PostgreSQL audit option');
 const {counts,handlers,pages}=inventoryPostgresRoutes();
 console.log(JSON.stringify(args.includes('--json')?{static_inventory_only:true,application_wide_ready:false,counts,handlers,pages}:{static_inventory_only:true,application_wide_ready:false,counts},null,2));
 if(args.includes('--require-complete')&&(counts.blocked_handlers||counts.blocked_pages))process.exitCode=1;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
