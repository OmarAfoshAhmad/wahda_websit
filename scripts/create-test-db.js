"use strict";

/**
 * ينشئ قاعدة اختبار كاملة بكل كائنات الإنتاج (triggers، فهارس جزئية، قيود) دون إعادة تشغيل الـmigrations القديمة
 * التي لا تعمل بالترتيب على قاعدة فارغة: يطبّق scripts/test-db/baseline.sql ثم prisma migrate deploy للأحدث.
 *
 * الاستعمال: TEST_DATABASE_URL=postgresql://user:pass@host:5432/waad_something_test node scripts/create-test-db.js
 * يتطلب وجود psql في PATH، وأن يحتوي اسم القاعدة على test (نفس حارس اختبارات التكامل). تُعاد إنشاء القاعدة من الصفر.
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { assertTestDatabase } = require("./assert-test-database.js");

const url = process.env.TEST_DATABASE_URL;
assertTestDatabase(url);

const target = new URL(url);
const dbName = decodeURIComponent(target.pathname.replace(/^\/+/, ""));
const admin = new URL(url);
admin.pathname = "/postgres";
admin.search = "";

function psql(connection, args) {
  const result = spawnSync("psql", [connection, "-v", "ON_ERROR_STOP=1", "-q", ...args], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`psql failed (${args.join(" ")})`);
}

psql(admin.toString(), ["-c", `DROP DATABASE IF EXISTS "${dbName}"`]);
psql(admin.toString(), ["-c", `CREATE DATABASE "${dbName}"`]);
psql(url, ["-f", path.resolve(__dirname, "test-db", "baseline.sql")]);

const deploy = spawnSync(process.execPath, [path.resolve("node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url },
});
if (deploy.status !== 0) throw new Error("prisma migrate deploy failed");
console.log(`Test database ${dbName} is ready.`);
