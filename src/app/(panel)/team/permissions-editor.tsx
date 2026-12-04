"use client";

import { SearchableSelect } from "@/components/searchable-select";

import { Check, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui";
import { toFaDigits } from "@/lib/format";
import {postFinancial} from '@/lib/financial-client';
import {BRANCH_REFERRAL_PERMISSION} from '@/lib/perms-shared';

type Catalog = { group: string; perms: Array<{ key: string; label: string }> };
type Perm = { perm: string; effect: "allow" | "deny" };

/** ویرایشگر دسترسی ریز کاربر — خروجی PUT به /api/team/permissions */
export function PermissionsEditor({ users, currentUserRole }: { users: Array<{ id: number; name: string; role: string }>; currentUserRole: string }) {
  const toast = useToast();
  const [catalog, setCatalog] = useState<Catalog[]>([]);
  const [templates, setTemplates] = useState<Record<string, { label: string; perms: string[] }>>({});
  const [userId, setUserId] = useState<number>(users[0]?.id ?? 0);
  const [perms, setPerms] = useState<Map<string, "allow" | "deny">>(new Map());
  const [loading, setLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loadedUser,setLoadedUser]=useState(0),[loadError,setLoadError]=useState('');
  const request=useRef<AbortController|null>(null);

  async function permissionData(url:string,signal?:AbortSignal){
    const response=await fetch(url,{signal,cache:'no-store'});
    const data=await response.json();
    if(!response.ok)throw Error(data.error??'دسترسی‌ها خوانده نشد.');
    return data;
  }

  useEffect(() => {
    const controller=new AbortController();
    permissionData("/api/team/permissions",controller.signal).then((d) => {
      setCatalog(d.catalog ?? []);
      setTemplates(d.templates ?? {});
    }).catch(error=>{if(!controller.signal.aborted)setLoadError(error.message);});
    return ()=>controller.abort();
  }, []);

  const load = (uid: number) => {
    request.current?.abort();
    const controller=new AbortController();request.current=controller;
    setLoading(true);
    setLoadError('');
    setLoadedUser(0);
    setDirty(false);
    permissionData(`/api/team/permissions?user_id=${uid}`,controller.signal).then((d) => {
      if(controller.signal.aborted)return;
      const m = new Map<string, "allow" | "deny">();
      for (const p of d.userPerms ?? []) m.set(p.perm, p.effect);
      setPerms(m);
      setLoadedUser(uid);
    }).catch(error=>{if(!controller.signal.aborted)setLoadError(error.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  };

  useEffect(() => {if(userId)load(userId);return ()=>request.current?.abort();}, [userId]);

  const toggle = (key: string, effect: "allow" | "deny") => {
    setPerms((prev) => {
      const next = new Map(prev);
      if (next.get(key) === effect) next.delete(key);
      else next.set(key, effect);
      return next;
    });
    setDirty(true);
  };

  const applyTemplate = (key: string) => {
    const tpl = templates[key];
    if (!tpl) return;
    const m = new Map<string, "allow" | "deny">();
    for (const p of tpl.perms) m.set(p, "allow");
    setPerms(prev=>{
      const current=prev.get(BRANCH_REFERRAL_PERMISSION);
      if(current)m.set(BRANCH_REFERRAL_PERMISSION,current);
      return m;
    });
    setDirty(true);
    toast(`قالب «${tpl.label}» اعمال شد — برای ثبت، ذخیره کنید`);
  };

  const copyFrom = (sourceId: number) => {
    const source = users.find((u) => u.id === sourceId);
    if (!source||loadedUser!==userId||loading) return;
    request.current?.abort();
    const controller=new AbortController();request.current=controller;
    setLoading(true);
    permissionData(`/api/team/permissions?user_id=${sourceId}`,controller.signal).then((d) => {
      if(controller.signal.aborted)return;
      const m = new Map<string, "allow" | "deny">();
      for (const p of d.userPerms ?? []) if(p.perm!==BRANCH_REFERRAL_PERMISSION)m.set(p.perm, p.effect);
      setPerms(prev=>{
        const current=prev.get(BRANCH_REFERRAL_PERMISSION);
        if(current)m.set(BRANCH_REFERRAL_PERMISSION,current);
        return m;
      });
      setDirty(true);
      toast(`دسترسی از «${source.name}» کپی شد — برای ثبت، ذخیره کنید`);
    }).catch(error=>{if(!controller.signal.aborted)toast(error.message,'error');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  };

  const save = async () => {
    if(loadedUser!==userId||loading||!dirty)return;
    try{await postFinancial('/api/team/permissions',{user_id:userId,perms:[...perms.entries()].map(([perm,effect])=>({perm,effect}))},'PUT');toast('دسترسی‌ها ذخیره شد');setDirty(false);}
    catch(error){toast(error instanceof Error?error.message:'خطا در ذخیره دسترسی‌ها','error');}
  };

  const resetToRole = () => { setPerms(new Map()); setDirty(true); };

  const allowedCount = useMemo(() => [...perms.values()].filter((e) => e === "allow").length, [perms]);

  const selectedUser = users.find((u) => u.id === userId);

  return (
    <section className="card card-pad">
      <h2 className="section-title mb-1">دسترسی‌های دقیق کاربر</h2>
      <p className="text-xs text-zinc-400 mb-3">
        دسترسی شخصی بر نقش اولویت دارد. بدون هیچ تنظیم شخصی، دسترسی‌های نقش اعمال می‌شود. «ممنوع» همیشه برنده است.
      </p>
      {loadError&&<p role="alert" className="mb-3 text-sm text-red-600">{loadError} <button type="button" className="btn-secondary btn-sm" onClick={()=>load(userId)}>تلاش دوباره</button></p>}

      <div className="flex flex-wrap items-end gap-2 mb-4">
        <div>
          <label className="label" htmlFor="perm-user">کاربر</label>
          <SearchableSelect id="perm-user" className="input w-56" value={userId} onChange={(e) => setUserId(Number(e.target.value))}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </SearchableSelect>
        </div>
        <div>
          <label className="label" htmlFor="perm-tpl">قالب آماده</label>
          <SearchableSelect id="perm-tpl" className="input w-44" value="" disabled={loading||loadedUser!==userId} onChange={(e) => e.target.value && applyTemplate(e.target.value)}>
            <option value="">اعمال قالب…</option>
            {Object.entries(templates).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
          </SearchableSelect>
        </div>
        <div>
          <label className="label" htmlFor="perm-copy">کپی از کاربر</label>
          <SearchableSelect id="perm-copy" className="input w-44" value="" disabled={loading||loadedUser!==userId} onChange={(e) => e.target.value && copyFrom(Number(e.target.value))}>
            <option value="">انتخاب…</option>
            {users.filter((u) => u.id !== userId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </SearchableSelect>
        </div>
        <div className="flex gap-2 mr-auto">
          <button className="btn-secondary btn-sm" onClick={resetToRole} disabled={loading||loadedUser!==userId}>حالت نقش پیش‌فرض</button>
          <button className="btn-primary btn-sm" onClick={save} disabled={loading||loadedUser!==userId||!dirty}>
            ذخیره {dirty ? "•" : ""} {allowedCount > 0 && `(${toFaDigits(allowedCount)})`}
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-zinc-400">در حال بارگذاری…</p>
      ) : loadedUser===userId ? (
        <div className="space-y-4">
          {catalog.map((g) => (
            <div key={g.group}>
              <div className="text-[13px] font-semibold text-zinc-500 mb-1.5">{g.group}</div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                {g.perms.map((p) => {
                  const state = perms.get(p.key);
                  return (
                    <div key={p.key} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px] transition ${state ? "border-brand-300 dark:border-brand-700 bg-brand-50/50 dark:bg-brand-500/5" : "border-zinc-200 dark:border-zinc-800"}`}>
                      <span className="flex-1 min-w-0 truncate" title={p.key}>{p.label}</span>
                      <button
                        type="button"
                        aria-pressed={state === "allow"}
                        onClick={() => toggle(p.key, "allow")}
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-medium transition ${state === "allow" ? "bg-emerald-600 text-white" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 hover:bg-emerald-100"}`}
                        title="اجازه"
                      >
                        <Check size={12} strokeWidth={3} />
                      </button>
                      <button
                        type="button"
                        aria-pressed={state === "deny"}
                        onClick={() => toggle(p.key, "deny")}
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-medium transition ${state === "deny" ? "bg-red-600 text-white" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 hover:bg-red-100"}`}
                        title="ممنوع (حتی اگر نقش اجازه دهد)"
                      >
                        <X size={12} strokeWidth={3} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {selectedUser && (
        <p className="text-xs text-zinc-400 mt-3">
          نقش پایه: <span className="badge-gray">{selectedUser.role}</span> — تغییرات بعد از ذخیره فوراً روی همه مسیرهای API اعمال می‌شود.
        </p>
      )}
    </section>
  );
}
