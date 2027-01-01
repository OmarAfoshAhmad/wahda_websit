/**
 * In-memory rate limiter.
 * تم إلغاء Redis نهائياً لتبسيط البنية التحتية وتجنب مشاكل الاتصال.
 */

interface Bucket {
  count: number;
  resetAt: number; // timestamp ms
}

import prisma from "@/lib/prisma";

const store = new Map<string, Bucket>();
const MAX_STORE_SIZE = 10_000;

interface RateLimitConfig {
  windowMs: number;
  maxAttempts: number;
}

const RATE_LIMITS: Record<string, RateLimitConfig> = {
  login: { windowMs: 15 * 60 * 1000, maxAttempts: 7 },
  // سقف احتياطي لكل اسم مستخدم مهما كان مصدر المحاولة (أعلى من سقف «IP + اسم») حتى لا يقفل مهاجم الحساب بسهولة.
  loginUser: { windowMs: 15 * 60 * 1000, maxAttempts: 25 },
  // سقف لكل عنوان IP عبر كل الأسماء (يمنع تجريب أسماء كثيرة من مصدر واحد)؛ يعدّ الناجح أيضًا فهو أعلى لتحمّل مكتب خلف عنوان واحد.
  loginIp: { windowMs: 15 * 60 * 1000, maxAttempts: 100 },
  search: { windowMs: 60 * 1000, maxAttempts: 60 },
  deduct: { windowMs: 60 * 1000, maxAttempts: 30 },
  api: { windowMs: 60 * 1000, maxAttempts: 100 },
};

const DEFAULT_CONFIG: RateLimitConfig = { windowMs: 15 * 60 * 1000, maxAttempts: 10 };

function formatRateLimitMessage(remainingSec: number): string {
  if (remainingSec > 60) {
    const remainingMinutes = Math.ceil(remainingSec / 60);
    return `تم تجاوز الحد المسموح به. يرجى المحاولة بعد ${remainingMinutes} دقيقة.`;
  }
  return `تم تجاوز الحد المسموح به. يرجى المحاولة بعد ${remainingSec} ثانية.`;
}

/** فئات تُحفظ في قاعدة البيانات (تبقى بعد إعادة التشغيل ومشتركة بين النسخ)؛ الباقي في الذاكرة للسرعة. */
const PERSISTENT_CATEGORIES = new Set(["login", "loginUser", "loginIp"]);

async function checkPersistentRateLimit(key: string, config: RateLimitConfig): Promise<string | null | undefined> {
  try {
    const windowSec = Math.ceil(config.windowMs / 1000);
    const rows = await prisma.$queryRaw<Array<{ count: number; remaining_sec: number }>>`
      INSERT INTO "RateLimitBucket" ("key", "count", "reset_at")
      VALUES (${key}, 1, now() + make_interval(secs => ${windowSec}))
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitBucket"."reset_at" <= now() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
        "reset_at" = CASE WHEN "RateLimitBucket"."reset_at" <= now() THEN now() + make_interval(secs => ${windowSec}) ELSE "RateLimitBucket"."reset_at" END
      RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("reset_at" - now()))))::int AS remaining_sec
    `;
    if (Math.random() < 0.01) void prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "reset_at" < now()`.catch(() => undefined);
    const row = rows[0];
    if (!row) return undefined;
    return row.count > config.maxAttempts ? formatRateLimitMessage(row.remaining_sec) : null;
  } catch {
    return undefined; // تعذّر الوصول للقاعدة: نرجع للعدّاد في الذاكرة بدل منع الجميع.
  }
}

export async function checkRateLimit(key: string, category: string = "login"): Promise<string | null> {
  const config = RATE_LIMITS[category] ?? DEFAULT_CONFIG;
  if (PERSISTENT_CATEGORIES.has(category)) {
    const persistent = await checkPersistentRateLimit(`${category}:${key}`, config);
    if (persistent !== undefined) return persistent;
  }
  const now = Date.now();
  const bucket = store.get(key);

  if (!bucket || now >= bucket.resetAt) {
    if (store.size >= MAX_STORE_SIZE) {
      const oldest = store.entries().next().value;
      if (oldest) store.delete(oldest[0]);
    }
    store.set(key, { count: 1, resetAt: now + config.windowMs });
    return null;
  }

  if (bucket.count >= config.maxAttempts) {
    const remainingSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return formatRateLimitMessage(remainingSec);
  }

  bucket.count += 1;
  return null;
}

export async function resetRateLimit(key: string, category: string = "login"): Promise<void> {
  store.delete(key);
  if (PERSISTENT_CATEGORIES.has(category)) {
    await prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${`${category}:${key}`}`.catch(() => undefined);
  }
}

// Cleanup interval
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of store.entries()) {
      if (now >= bucket.resetAt) store.delete(key);
    }
  }, 5 * 60 * 1000);
}
