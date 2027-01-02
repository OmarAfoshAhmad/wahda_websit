This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## اختبارات التكامل (قاعدة بيانات حقيقية)

```bash
# 1) إنشاء قاعدة اختبار كاملة (يجب أن يحتوي اسمها على test؛ تُعاد إنشاؤها من الصفر، ويلزم psql في PATH)
TEST_DATABASE_URL=postgresql://postgres:<password>@localhost:5432/waad_itest_test npm run test:db:create

# 2) تشغيل الاختبارات
TEST_DATABASE_URL=postgresql://postgres:<password>@localhost:5432/waad_itest_test npm run test:integration
```

الـmigrations القديمة لا تعمل بالترتيب على قاعدة فارغة، لذلك تُبنى قاعدة الاختبار من `scripts/test-db/baseline.sql`
(تحمل كل كائنات الإنتاج: triggers وفهارس جزئية وقيود، حتى `20261214120000`) ثم تُطبَّق الأحدث بـ `prisma migrate deploy`.
ملفات التكامل التي تبدأ بـ «ضد لقطة إنتاج» (company-scope وproblem-management وغيرها) تحتاج بيانات حقيقية في القاعدة ولا تنجح على قاعدة فارغة.
