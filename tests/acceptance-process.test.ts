import {it} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {stopAcceptanceProcess} from '../scripts/acceptance-process';

it('finishes shutdown after a real signal exit instead of waiting for an impossible second exit event', {timeout:5000},async()=>{
 const child=spawn(process.execPath,['-e','process.stdout.write("ready\\n");setInterval(()=>{},1000)'],{stdio:['ignore','pipe','ignore'],windowsHide:true});
 try{await once(child.stdout!,'data');await stopAcceptanceProcess(child);assert.notEqual(child.signalCode,null);assert.equal(child.exitCode,null);await stopAcceptanceProcess(child);}
 finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
});
it('accepts an already completed process and an absent process without creating pending shutdown work',async()=>{
 const child=spawn(process.execPath,['-e',''],{stdio:'ignore',windowsHide:true});await once(child,'exit');assert.equal(child.exitCode,0);await stopAcceptanceProcess(child);await stopAcceptanceProcess(undefined);
});
