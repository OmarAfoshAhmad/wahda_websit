"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, PauseCircle, PlayCircle, ShieldCheck, UserPlus } from "lucide-react";
import {
  createFacilityStaff,
  resetFacilityStaffPassword,
  setFacilityStaffActive,
  updateFacilityStaffPermissions,
} from "@/app/actions/facility-staff";
import { Button, Input } from "@/components/ui";

type Group = { id: string; label: string; keys: Array<{ key: string; label: string }> };
type Staff = { id: string; name: string; username: string; active: boolean; mustChangePassword: boolean; permissions: Record<string, boolean> };

export function FacilityStaffPanel({ groups, staff }: { groups: Group[]; staff: Staff[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, boolean>>({});

  const run = (action: () => Promise<{ error?: string }>, done: (result: never) => string, after?: () => void) => {
    setMessage(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) { setMessage({ ok: false, text: result.error }); return; }
      setMessage({ ok: true, text: done(result as never) });
      after?.();
      router.refresh();
    });
  };

  const openEditor = (member: Staff) => {
    setEditing(editing === member.id ? null : member.id);
    setDraft({ ...member.permissions });
  };

  return (
    <div className="space-y-5">
      {message && (
        <div className={`rounded-md border px-3 py-2 text-sm font-bold ${message.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}>{message.text}</div>
      )}

      <form
        className="grid gap-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          run(() => createFacilityStaff({ name, username }), (r: { tempPassword: string }) => `أُنشئ الحساب. كلمة المرور المؤقتة: ${r.tempPassword} (يُطلب تغييرها عند أول دخول)`, () => { setName(""); setUsername(""); });
        }}
      >
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="اسم الموظف أو الفرع" aria-label="الاسم" required />
        <Input value={username} onChange={(event) => setUsername(event.target.value.toLowerCase())} placeholder="اسم المستخدم (إنجليزي)" dir="ltr" aria-label="اسم المستخدم" required />
        <Button type="submit" disabled={pending}>{pending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : <UserPlus className="ml-1.5 h-4 w-4" />}إضافة حساب</Button>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {staff.length === 0 ? (
          <p className="p-8 text-center text-sm font-bold text-slate-500">لا توجد حسابات فرعية بعد.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {staff.map((member) => (
              <li key={member.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-black text-slate-900 dark:text-white">{member.name} {!member.active && <span className="mr-2 rounded bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-600">موقوف</span>}</p>
                    <p className="font-mono text-xs text-slate-500" dir="ltr">{member.username}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => openEditor(member)}><ShieldCheck className="ml-1 h-4 w-4" />الصلاحيات</Button>
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { if (window.confirm(`إعادة تعيين كلمة مرور «${member.name}»؟`)) run(() => resetFacilityStaffPassword(member.id), (r: { tempPassword: string }) => `كلمة المرور المؤقتة الجديدة: ${r.tempPassword}`); }}><KeyRound className="ml-1 h-4 w-4" />كلمة المرور</Button>
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => setFacilityStaffActive(member.id, !member.active), () => (member.active ? "أُوقف الحساب" : "أُعيد تفعيل الحساب"))}>
                      {member.active ? <PauseCircle className="ml-1 h-4 w-4" /> : <PlayCircle className="ml-1 h-4 w-4" />}{member.active ? "إيقاف" : "تفعيل"}
                    </Button>
                  </div>
                </div>

                {editing === member.id && (
                  <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/30">
                    {groups.map((group) => (
                      <div key={group.id}>
                        <p className="mb-1.5 text-[11px] font-black text-slate-500">{group.label}</p>
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          {group.keys.map((item) => (
                            <label key={item.key} className="flex cursor-pointer items-center gap-2 rounded-md bg-white px-3 py-2 text-[13px] font-bold text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                              <input type="checkbox" checked={Boolean(draft[item.key])} onChange={(event) => setDraft((prev) => ({ ...prev, [item.key]: event.target.checked }))} />
                              {item.label}
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <Button type="button" size="sm" disabled={pending} onClick={() => run(() => updateFacilityStaffPermissions(member.id, draft), (r: { changed: number }) => `حُفظت الصلاحيات (تغيّر ${r.changed})`, () => setEditing(null))}>حفظ الصلاحيات</Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>إلغاء</Button>
                    </div>
                    <p className="text-[11px] text-slate-500">تظهر هنا الصلاحيات التي تملكها أنت فقط؛ ما تسحبه منك يسقط عن موظفيك تلقائيًا.</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
