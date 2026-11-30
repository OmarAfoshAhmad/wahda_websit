-- لاسترجاع حالة "مكتمل" بمصدرها عند التراجع عن فتح وثيقة.
ALTER TABLE "BeneficiaryPeriodSnapshot" ADD COLUMN "completed_via" TEXT;
