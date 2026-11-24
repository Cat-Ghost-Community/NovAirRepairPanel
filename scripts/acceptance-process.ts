import {once} from 'node:events';
import type {ChildProcess} from 'node:child_process';

/** A signal-terminated process has a null exitCode and a non-null signalCode.
 * Keep one exit promise across graceful shutdown and forced termination. */
export async function stopAcceptanceProcess(child:ChildProcess|undefined){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const exited=once(child,'exit');
 if(!child.kill('SIGTERM'))throw Error('Unable to stop owned acceptance process');
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([exited,new Promise<void>(resolve=>{timer=setTimeout(resolve,10000);})]);}
 finally{if(timer)clearTimeout(timer);}
 if(child.exitCode===null&&child.signalCode===null){if(!child.kill('SIGKILL'))throw Error('Unable to terminate owned acceptance process');await exited;}
}
