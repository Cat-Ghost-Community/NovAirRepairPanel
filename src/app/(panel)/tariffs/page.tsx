import { requirePageAccess } from "@/lib/page-access";

import {postgresShellState} from '@/lib/db/pg-shell';
import {hasPerm} from '@/lib/perms-shared';
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { TariffsClient } from "./tariffs-client";

export const dynamic = "force-dynamic";

export default async function TariffsPage() {
  await requirePageAccess("/tariffs");
  const cookieStore = await cookies();
  const native=(await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get('repaid_branch')?.value));
  const session = native.session;
  if (!session) redirect("/login");
  if (!(hasPerm(native.permissions,'repairs.view'))) redirect("/");
  const canManage = hasPerm(native.permissions,'settings.edit');

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head">
        <div>
          <h1 className="page-title">تعرفه تعمیرات</h1>
          <p className="page-sub">
            اجرت، مدت و گارانتی هر نوع دستگاه/ایراد را یک‌بار تعیین کنید؛ بعد در پذیرش، برآورد و فاکتور با یک انتخاب استفاده می‌شود.
          </p>
        </div>
      </div>
      <TariffsClient canManage={canManage} />
    </div>
  );
}
