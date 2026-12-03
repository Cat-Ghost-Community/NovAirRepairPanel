"use client";

import { SearchableSelect } from "@/components/searchable-select";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast, Modal } from "@/components/ui";
import { Pencil } from "lucide-react";
import {ROLE_LABELS,ROLE_ORDER} from '@/lib/auth-roles';

type Branch = { id: number; name: string };

function RolePicker({roles,onChange,canAssignOwner,disabled}:{roles:string[];onChange:(roles:string[])=>void;canAssignOwner:boolean;disabled:boolean}){
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="label">نقش‌های کاربر</legend>
    <div className="grid gap-2 sm:grid-cols-2">
      {ROLE_ORDER.map(role=>{
        const selected=roles.includes(role);
        const senior=role==='owner'||role==='admin';
        if(role==='owner'&&!canAssignOwner&&!selected)return null;
        return <label key={role} className="flex items-center gap-2 rounded-lg border border-zinc-200 p-2 text-sm dark:border-zinc-700">
          <input type="checkbox" checked={selected} disabled={role==='owner'&&!canAssignOwner} onChange={()=>{
            const updated=new Set(roles);
            if(selected)updated.delete(role);
            else{
              if(senior)updated.delete(role==='owner'?'admin':'owner');
              updated.add(role);
            }
            onChange(ROLE_ORDER.filter(role=>updated.has(role)));
          }}/>
          {ROLE_LABELS[role]}
        </label>;
      })}
    </div>
  </fieldset>;
}
function needsBranch(roles:readonly string[]){
  return !roles.some(role=>role==='owner'||role==='admin')||roles.some(role=>role==='technician'||role==='repair_manager');
}

/** افزودن کاربر جدید — فقط مدیران ارشد مجاز */
export function AddUserButton({ branches,canAssignOwner }: { branches: Branch[];canAssignOwner:boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", email: "", password: "", roles: ["technician"], branch_id: "", phone: "" });
  const operation=useRef<{payload:string;key:string}|null>(null);

  const submit = async () => {
    if (busy) return;
    if (!f.roles.length || !f.branch_id && needsBranch(f.roles)) { toast("دست‌کم یک نقش و شعبهٔ لازم را انتخاب کنید.", "error"); return; }
    if (!f.name.trim() || !f.email.trim() || f.password.length < 12 || f.password.length > 1024) {
      toast("نام، ایمیل و گذرواژه (۱۲ تا ۱۰۲۴ نویسه) را کامل کنید.", "error");
      return;
    }
    setBusy(true);
    try {
      const payload=JSON.stringify({ ...f, branch_id: f.branch_id || null });
      if(operation.current?.payload!==payload)operation.current={payload,key:crypto.randomUUID()};
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key":operation.current.key },
        body: payload,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "خطا در ثبت کاربر");
      operation.current=null;
      toast(`کاربر «${f.name}» اضافه شد`);
      setOpen(false);
      setF({ name: "", email: "", password: "", roles: ["technician"], branch_id: "", phone: "" });
      router.refresh();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn-primary btn-sm" onClick={() => setOpen(true)}>+ افزودن کاربر</button>
      <Modal open={open} onClose={() => setOpen(false)} title="افزودن کاربر جدید">
        <div className="space-y-3">
          <div>
            <label htmlFor="add-user-name" className="label">نام و نام خانوادگی *</label>
            <input id="add-user-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="مثلاً علی رضایی" />
          </div>
          <div>
            <label htmlFor="add-user-email" className="label">ایمیل (نام کاربری ورود) *</label>
            <input id="add-user-email" className="input" dir="ltr" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="user@shop.local" />
          </div>
          <div>
            <label htmlFor="add-user-password" className="label">گذرواژه * (حداقل ۱۲ نویسه)</label>
            <input id="add-user-password" className="input" dir="ltr" type="password" autoComplete="new-password" minLength={12} maxLength={1024} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </div>
          <RolePicker roles={f.roles} onChange={roles=>setF({...f,roles})} canAssignOwner={canAssignOwner} disabled={busy}/>
          <div>
            <div>
              <label htmlFor="add-user-branch" className="label">شعبه</label>
              <SearchableSelect id="add-user-branch" className="input" value={f.branch_id} onChange={(e) => setF({ ...f, branch_id: e.target.value })}>
                <option value="">{needsBranch(f.roles) ? "انتخاب شعبه" : "بدون شعبهٔ کاری"}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </SearchableSelect>
            </div>
          </div>
          <div>
            <label htmlFor="add-user-phone" className="label">موبایل</label>
            <input id="add-user-phone" className="input" dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="09xxxxxxxxx" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>انصراف</button>
            <button className="btn-primary btn-sm" disabled={busy} onClick={submit}>ثبت کاربر</button>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** ویرایش کاربر — نقش/شعبه/فعال‌سازی/ریست رمز */
export function UserActions({user,branches,canAssignOwner}:{user:{id:number;name:string;phone:string|null;roles:string[];role_revision:number;branch_id:number|null;branch_name:string|null;is_active:number};branches:Branch[];canAssignOwner:boolean}) {
  const toast = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roles,setRoles]=useState(user.roles);
  const [revision,setRevision]=useState(user.role_revision);
  const [branchId, setBranchId] = useState(String(user.branch_id ?? ""));
  const [newPw, setNewPw] = useState("");
  const [name,setName]=useState(user.name),[phone,setPhone]=useState(user.phone??'');
  const operation=useRef<{payload:string;key:string}|null>(null);

  const patch = async (body: Record<string, unknown>, msg: string) => {
    if(busy)return;
    setBusy(true);
    try {
      const payload=JSON.stringify(body);if(operation.current?.payload!==payload)operation.current={payload,key:crypto.randomUUID()};
      const res = await fetch(`/api/users/${user.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "Idempotency-Key":operation.current.key },
        body: payload,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "خطا");
      operation.current=null;
      toast(msg);
      router.refresh();
      setOpen(false);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className="btn-ghost btn-sm" onClick={()=>{setRoles(user.roles);setRevision(user.role_revision);setBranchId(String(user.branch_id??''));setName(user.name);setPhone(user.phone??'');setNewPw('');operation.current=null;setOpen(true);}} title="ویرایش"><Pencil size={13} /></button>
      <Modal open={open} onClose={() => setOpen(false)} title={`ویرایش «${user.name}»`}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="label">نام کارمند</span><input className="input" value={name} onChange={event=>setName(event.target.value)} maxLength={180} disabled={busy}/></label>
            <label><span className="label">شماره موبایل</span><input className="input" value={phone} onChange={event=>setPhone(event.target.value)} type="tel" dir="ltr" disabled={busy}/></label>
          </div>
          <RolePicker roles={roles} onChange={setRoles} canAssignOwner={canAssignOwner} disabled={busy}/>
          <div>
            <div>
              <label className="label">شعبه</label>
              <SearchableSelect className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">{needsBranch(roles) ? "انتخاب شعبه" : "بدون شعبهٔ کاری"}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                {user.branch_id!=null&&!branches.some(b=>b.id===user.branch_id)&&<option value={user.branch_id} disabled>{user.branch_name??'شعبهٔ قبلی'} (غیرفعال)</option>}
              </SearchableSelect>
            </div>
          </div>
          <div>
            <label className="label">ریست گذرواژه (خالی = بدون تغییر)</label>
            <input className="input" type="password" autoComplete="new-password" dir="ltr" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="گذرواژه جدید…" />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>انصراف</button>
            <button
              className="btn-primary btn-sm"
              disabled={busy||!name.trim()||!roles.length||(!branchId&&needsBranch(roles)&&user.branch_id!==null)}
              onClick={() => {
                const body: Record<string, unknown> = {name,phone,roles,expected_role_revision:revision,branch_id:branchId||null};
                if (newPw) body.password = newPw;
                patch(body, "کاربر به‌روزرسانی شد");
              }}
            >
              ذخیره
            </button>
            {user.is_active ? (
              <button className="btn-ghost btn-sm text-red-600" disabled={busy} onClick={() => patch({ is_active: 0, expected_role_revision:revision }, `«${user.name}» غیرفعال شد`)}>غیرفعال‌سازی</button>
            ) : (
              <button className="btn-ghost btn-sm text-emerald-600" disabled={busy} onClick={() => patch({ is_active: 1, expected_role_revision:revision }, `«${user.name}» فعال شد`)}>فعال‌سازی</button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
