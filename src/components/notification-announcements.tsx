'use client';
import {useEffect,useState} from 'react';
import {useToast} from './ui';
import {toFaDigits} from '@/lib/format';

type Notice={id:number;title:string|null;body:string|null;link:string|null};
type Channel='desktop'|'sound';
let audio:AudioContext|undefined;
const preferenceKey=(user:number,channel:Channel)=>'repaid.notifications.'+user+'.'+channel;
function enabled(user:number,channel:Channel){
 try{return localStorage.getItem(preferenceKey(user,channel))==='1';}
 catch{return false;}
}
async function unlockAudio(){
 audio??=new AudioContext();
 if(audio.state!=='running')await audio.resume();
}
function playChime(){
 if(!audio||audio.state!=='running')return;
 const now=audio.currentTime;
 const oscillator=audio.createOscillator(),volume=audio.createGain();
 oscillator.frequency.setValueAtTime(620,now);
 oscillator.frequency.setValueAtTime(810,now+.095);
 volume.gain.setValueAtTime(.075,now);
 volume.gain.exponentialRampToValueAtTime(.001,now+.22);
 oscillator.connect(volume).connect(audio.destination);
 oscillator.onended=()=>{oscillator.disconnect();volume.disconnect();};
 oscillator.start(now);
 oscillator.stop(now+.22);
}

export function NotificationPreferences({userId}:{userId:number}){
 const [desktop,setDesktop]=useState(()=>enabled(userId,'desktop'));
 const [sound,setSound]=useState(()=>enabled(userId,'sound'));
 const [status,setStatus]=useState('');
 const [pending,setPending]=useState(false);
 useEffect(()=>{
  const sync=()=>{setDesktop(enabled(userId,'desktop'));setSound(enabled(userId,'sound'));};
  window.addEventListener('storage',sync);
  return ()=>window.removeEventListener('storage',sync);
 },[userId]);
 async function toggle(channel:Channel){
  setPending(true);
  try{
   const next=!(channel==='desktop'?desktop:sound);
   if(next&&channel==='desktop'){
    if(!window.isSecureContext||!('Notification' in window)){setStatus('اعلان رومیزی در این مرورگر یا اتصال در دسترس نیست.');return;}
    if(await Notification.requestPermission()!=='granted'){setStatus('برای اعلان رومیزی، دسترسی اعلان‌ها را در تنظیمات مرورگر مجاز کنید.');return;}
   }
   if(next&&channel==='sound'){await unlockAudio();playChime();}
   localStorage.setItem(preferenceKey(userId,channel),next?'1':'0');
   if(channel==='desktop')setDesktop(next);else setSound(next);
   setStatus('');
   window.dispatchEvent(new Event('repaid:notification-preferences'));
  }catch{setStatus('تنظیم اعلان در این مرورگر ذخیره نشد.');}
  finally{setPending(false);}
 }
 return <div className="border-t border-zinc-200 px-3 py-2.5 dark:border-zinc-700">
  <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
   <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={desktop} disabled={pending} onChange={()=>void toggle('desktop')}/>اعلان رومیزی</label>
   <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={sound} disabled={pending} onChange={()=>void toggle('sound')}/>صدای اعلان</label>
  </div>
  {status&&<p className="mt-2 text-xs text-zinc-600 dark:text-zinc-300" role="status">{status}</p>}
 </div>;
}

export function NotificationAnnouncements({userId,branch}:{userId:number;branch:number|null}){
 const toast=useToast();
 useEffect(()=>{
  let alive=true,timer:ReturnType<typeof setTimeout>|undefined,inFlight=false;const controller=new AbortController();
  async function poll(){
   if(!alive||inFlight)return;
   const desktopReady=enabled(userId,'desktop')&&'Notification' in window&&Notification.permission==='granted';
   if(document.hidden&&!desktopReady){timer=setTimeout(()=>void poll(),15000);return;}
   inFlight=true;
   try{
    const response=await fetch('/api/notifications/deliveries',{method:'POST',signal:controller.signal,cache:'no-store'});
    if(!response.ok)throw Error('Notification delivery unavailable');
    const data=await response.json() as {notifications:Notice[]};if(!alive)return;
    const notices=data.notifications.filter(notice=>!(notice.link?.startsWith('/chat?c=')&&!document.hidden&&location.pathname==='/chat'&&new URLSearchParams(location.search).get('c')===new URL(notice.link,location.origin).searchParams.get('c')));
    if(notices.length){
     const notice=notices[notices.length-1],body=notices.length===1?[notice.title,notice.body].filter(Boolean).join(': '):`${toFaDigits(notices.length)} اعلان جدید؛ فهرست اعلان‌ها را بررسی کنید.`;
     if(enabled(userId,'sound'))playChime();
     if(document.hidden&&desktopReady){
      const notification=new Notification('تعمیرکار',{body:'اعلان تازه در صندوق اعلان‌ها',tag:'repaid-notice-'+notice.id,silent:true});
      notification.onclick=()=>{window.focus();window.dispatchEvent(new Event('repaid:open-notifications'));notification.close();};
     }else if(!document.hidden)toast(body,'info');
    }
    if(data.notifications.length)window.dispatchEvent(new Event('repaid:notifications'));
   }catch(cause){if(!controller.signal.aborted)console.warn('Notification announcements unavailable',cause instanceof Error?cause.message:'request failed');}
   finally{inFlight=false;if(alive)timer=setTimeout(()=>void poll(),15000);}
  }
  const wake=()=>{if(timer)clearTimeout(timer);void poll();};
  const unlock=()=>{if(enabled(userId,'sound')&&'AudioContext' in window)void unlockAudio().catch(()=>{/* Browser requires a user gesture. */});};
  void poll();window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);
  window.addEventListener('repaid:notification-preferences',wake);window.addEventListener('storage',wake);
  document.addEventListener('pointerdown',unlock);document.addEventListener('keydown',unlock);
  return()=>{alive=false;controller.abort();if(timer)clearTimeout(timer);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);
   window.removeEventListener('repaid:notification-preferences',wake);window.removeEventListener('storage',wake);
   document.removeEventListener('pointerdown',unlock);document.removeEventListener('keydown',unlock);
  };
 },[userId,branch,toast]);
 return null;
}
