'use client';
import {useEffect,type ReactNode} from 'react';

export function ThemeInitEffect({children}:{children?:ReactNode}){
 useEffect(()=>{
  try{
   const saved=localStorage.getItem('repaid_theme');
   const dark=saved?saved==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;
   document.documentElement.classList.toggle('dark',dark);
  }catch{}
 },[]);
 return <>{children}</>;
}
