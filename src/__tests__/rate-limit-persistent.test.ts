import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const executeRaw = vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(1));
vi.mock("@/lib/prisma", () => ({ default: { $queryRaw: (...args: unknown[]) => queryRaw(...args), $executeRaw: (...args: unknown[]) => executeRaw(...args) } }));

import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";

describe("تحديد المحاولات المحفوظ في القاعدة", () => {
  beforeEach(() => { queryRaw.mockReset(); executeRaw.mockClear(); });

  it("يسمح حتى السقف ثم يمنع برسالة فيها الوقت المتبقي", async () => {
    queryRaw.mockResolvedValueOnce([{ count: 7, remaining_sec: 120 }]);
    expect(await checkRateLimit("1.1.1.1:user", "login")).toBeNull();
    queryRaw.mockResolvedValueOnce([{ count: 8, remaining_sec: 120 }]);
    expect(await checkRateLimit("1.1.1.1:user", "login")).toContain("2 دقيقة");
  });

  it("السقف الاحتياطي للاسم أعلى من سقف (IP + اسم)", async () => {
    queryRaw.mockResolvedValueOnce([{ count: 25, remaining_sec: 60 }]);
    expect(await checkRateLimit("user", "loginUser")).toBeNull();
    queryRaw.mockResolvedValueOnce([{ count: 26, remaining_sec: 60 }]);
    expect(await checkRateLimit("user", "loginUser")).not.toBeNull();
  });

  it("إن تعذّرت القاعدة يرجع للعدّاد في الذاكرة ولا يمنع الجميع", async () => {
    queryRaw.mockRejectedValue(new Error("db down"));
    for (let i = 0; i < 7; i++) expect(await checkRateLimit("mem:user", "login")).toBeNull();
    expect(await checkRateLimit("mem:user", "login")).not.toBeNull();
    await resetRateLimit("mem:user", "login");
    expect(await checkRateLimit("mem:user", "login")).toBeNull();
  });
});
