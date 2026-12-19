import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { decryptBackup, encryptBackup } from "@/lib/backup-crypto";
import { GET as exportBackup } from "@/app/api/backup/export/route";
import { backupSchema } from "@/lib/backup-validation";
import { createRestoreJob, processRestoreJob } from "@/lib/restore-jobs";
import { assertBeneficiaryBalanceInvariant } from "@/lib/tx-balance-guard";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));
vi.mock("@/lib/session-guard", () => ({
  requireActiveFacilitySession: async () => ({ id: "facility", username: "fixture", role_v2: "SUPER_ADMIN" }),
}));

describe.skipIf(process.env.RUN_ISOLATED_APP_RESTORE_TEST !== "1")("restore of application backup ledger", () => {
  it("keeps policy periods and company shares on an isolated empty database", async () => {
    const db = new URL(process.env.DATABASE_URL!);
    expect(db.hostname).toBe("localhost");
    expect(db.pathname).toMatch(/^\/waad_app_restore_test_\d+$/);
    expect(await prisma.beneficiary.count()).toBe(0);
    const now = "2026-06-01T12:00:00.000Z";
    const entry = { beneficiary_id: "member", facility_id: "facility", company_id: "company", created_at: now };
    const backup = {
      version: "1.0", scope: "full", exported_at: now, includes_sensitive: false,
      data: {
        companies: [{ id: "company", name: "Test insurer", code: "RESTORE", general_ceiling: 600 }],
        policy_periods: [
          { id: "old", name: "Old", company_id: "company", starts_on: "2025-01-01", ends_on: "2025-12-31", status: "ARCHIVED", created_at: now },
          { id: "active", name: "Active", company_id: "company", starts_on: "2026-01-01", ends_on: "2026-12-31", status: "ACTIVE", created_at: now },
        ],
        policy_period_snapshots: [{ id: "snapshot", policy_period_id: "old", beneficiary_id: "member", company_id: "company", card_number: "RESTORE100", name: "TEST MEMBER", status: "ACTIVE", completed_via: null, total_balance: 600, remaining_balance: 550, spent: 50, created_at: now }],
        users: [{ id: "facility", name: "Test facility", username: "test-facility", created_at: now }],
        providers: [{ id: "member", name: "TEST MEMBER", card_number: "RESTORE100", company_id: "company", total_balance: 600, remaining_balance: 600, status: "ACTIVE", created_at: now }],
        transactions: [
          { ...entry, id: "active-debit", type: "GENERAL", amount: 100, actual_company_share: 35, actual_patient_share: 65, ceiling_consumed: 35, policy_period_id: "active", idempotency_key: "restore-test-key" },
          { ...entry, id: "archive-debit", type: "GENERAL", amount: 50, policy_period_id: "old", created_at: "2025-06-01T12:00:00Z" },
          { ...entry, id: "pharmacy-debit", type: "PHARMACY", amount: 90, policy_period_id: "active" },
          { ...entry, id: "unassigned-debit", type: "GENERAL", amount: 20, policy_period_id: null },
        ],
        audit_logs: [], notifications: [],
      },
    };
    const queued = await createRestoreJob({ username: "fixture", payload: encryptBackup(JSON.stringify(backup)) });
    expect(queued.job).toBeDefined();
    const restored = await processRestoreJob(queued.job!.id, "fixture");
    expect(restored).toMatchObject({ job: { status: "COMPLETED" } });
    const person = await prisma.beneficiary.findUniqueOrThrow({ where: { id: "member" } });
    expect(person.company_id).toBe("company");
    expect(Number(person.remaining_balance)).toBe(565);
    await assertBeneficiaryBalanceInvariant(prisma, "member", "application backup restore");
    const rows = await prisma.transaction.findMany({ orderBy: { id: "asc" } });
    expect(rows.map((r) => [r.id, r.policy_period_id])).toEqual([
      ["active-debit", "active"], ["archive-debit", "old"], ["pharmacy-debit", "active"], ["unassigned-debit", null],
    ]);
    expect(Number(rows[0].actual_company_share)).toBe(35);
    expect(rows[0].idempotency_key).toBe("restore-test-key");
    await expect(prisma.beneficiaryPeriodSnapshot.findUnique({ where: { id: "snapshot" } })).resolves.toMatchObject({ policy_period_id: "old" });

    const response = await exportBackup(new NextRequest("http://localhost/api/backup/export"));
    expect(response.status).toBe(200);
    const exported = backupSchema.parse(JSON.parse(decryptBackup(Buffer.from(await response.arrayBuffer()))));
    expect(exported.data.policy_periods?.map(({ id }) => id).sort()).toEqual(["active", "old"]);
    expect(exported.data.transactions.find(({ id }) => id === "active-debit")).toMatchObject({
      policy_period_id: "active", actual_company_share: 35, actual_patient_share: 65, idempotency_key: "restore-test-key",
    });
    expect(exported.data.policy_period_snapshots?.[0]).toMatchObject({ id: "snapshot", remaining_balance: 550 });
  });
});
