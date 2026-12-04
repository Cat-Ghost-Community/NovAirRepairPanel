import {type NextRequest} from 'next/server';
import {postgresFailure} from '@/lib/db/pg-http';
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {subscribePostgresLive} from '@/lib/db/pg-live';
import {BRANCH_REFERRAL_PERMISSION,hasPerm} from '@/lib/perms-shared';

export const dynamic = 'force-dynamic';
const sessionRefreshMs = 45_000;

export async function GET(req:NextRequest) {
  try {
    const {database,schema,scope,branchId,permissions} = await postgresFinancialRequest(req,undefined);
    const user = scope.session.user.id;
    const policy = [...permissions].sort().join('\n');
    const canSeeRepairs = hasPerm(permissions,'repairs.view');
    const topics = new Set([
      ...(canSeeRepairs?['repairs']:[]),
      ...(canSeeRepairs&&hasPerm(permissions,BRANCH_REFERRAL_PERMISSION)?['referrals']:[]),
      ...(hasPerm(permissions,'dashboard.view')?['operations']:[]),
    ]);
    const encoder = new TextEncoder();
    let dispose:(end?:boolean)=>void = ()=>{};
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed=false;
        let unsubscribe:(()=>void)|undefined;
        const close=(end=true)=>{
          if(closed)return;
          closed=true;
          clearTimeout(timeout);
          clearInterval(heartbeat);
          unsubscribe?.();
          req.signal.removeEventListener('abort',abort);
          if(end)controller.close();
        };
        const abort=()=>close();
        const write=(value:string)=>{
          if(closed)return;
          // Slow or suspended consumers reconnect and refresh their snapshot.
          if((controller.desiredSize??0)<-16){close();return;}
          controller.enqueue(encoder.encode(value));
        };
        let timeout: ReturnType<typeof setTimeout>;
        const revalidate=async()=>{
          try {
            const current=await postgresFinancialRequest(req,undefined);
            if(current.scope.session.user.id!==user||current.branchId!==branchId||
              [...current.permissions].sort().join('\n')!==policy)close();
            else if(!closed)timeout=setTimeout(revalidate,sessionRefreshMs);
          } catch { close(); }
        };
        timeout=setTimeout(revalidate,sessionRefreshMs);
        const heartbeat=setInterval(()=>write(': heartbeat\n\n'),15_000);
        dispose=close;
        req.signal.addEventListener('abort',abort,{once:true});
        if(req.signal.aborted){close();return;}
        write('retry: 3000\n\n');
        try {
          unsubscribe=await subscribePostgresLive(database,schema,{
            close,
            update(payload){
              const [topic,id]=payload.split(':');
              const personal=topic==='notifications'||topic==='chat'&&hasPerm(permissions,'chat.view');
              const eventBranch=topic==='referrals'&&scope.session.user.role!=='owner'?scope.session.user.branch_id:branchId;
              if(personal?id===String(user):topics.has(topic)&&(eventBranch===null?topic!=='referrals'||scope.session.user.role==='owner':id===String(eventBranch))){
                write(`event: update\ndata: ${topic}\n\n`);
              }
            },
          });
          if(closed)unsubscribe();
          else write('event: ready\ndata: connected\n\n');
        } catch { close(); }
      },
      cancel(){dispose(false);},
    });
    return new Response(stream,{headers:{
      'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'private, no-store, no-transform',
      'X-Accel-Buffering':'no',
    }});
  } catch(error) { return postgresFailure(error); }
}
