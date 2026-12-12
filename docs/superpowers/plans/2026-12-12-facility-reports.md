# Facility Reports Implementation Plan

> **For agentic workers:** use superpowers:executing-plans for inline implementation.

**Goal:** Give facilities a date-based movement report without document selection.
**Architecture:** One shared report query/scope module serves a server page and an Excel endpoint. Both use fresh facility sessions. Navigation exposes the report independently of allocation-window settings.
**Tech Stack:** Next.js App Router, TypeScript, Prisma, ExcelJS, Vitest.
**Spec:** `docs/superpowers/specs/2026-12-12-facility-reports-design.md`

## Global Constraints
- Facility ownership always comes from the authenticated session.
- Include current, archived and null-period service movements; no policy-period filter.
- Respect view_transactions; own-report export follows archive access because FACILITY cannot receive generic export_data. Exclude cancelled, CANCELLATION and SETTLEMENT entries.
- Tripoli day boundaries; no silently truncated print/export.

## Review Focus
- Forged facility/company query parameters cannot disclose other facilities.
- Legacy null-company movements remain reportable without selecting a company.
- Screen totals cover the whole result rather than the current page.
- Invalid or reversed dates display a useful error.
- Print/export include every filtered row up to an explicit limit.

### Task 1: Shared access, filters and query
Files: `src/lib/facility-reports.ts`, `src/__tests__/facility-reports.test.ts`.
Interfaces: `canUseFacilityReports(session)`, `requireFacilityReportAccess()`, `parseFacilityReportFilters(input)`, `buildFacilityReportWhere(access, filters)`, `getFacilityReport(access, filters, mode)`.
- [x] Write/run failing tests for scope, dates, period independence, totals and limits.
- [x] Implement using fixed facility_id, allowed companies and Tripoli dates; use one transaction for rows and aggregates.
- [x] Run targeted Vitest.

### Task 2: Report UI, export and entry point
Files: `src/app/my-reports/page.tsx`, `src/components/facility-report-table.tsx`, `src/app/api/export/facility-report/route.ts`, `src/lib/navigation.ts`, `src/components/shell.tsx`.
- [x] Add date/company form, full totals, pagination, full print view and Excel link.
- [x] Add endpoint tests for session/permission denial, forged scope, file contents and size limits.
- [x] Add “تقاريري” to facility navigation even when allocation window is disabled.
- [x] Run targeted tests, typecheck, lint changed files and a production build if available.
- [x] Review final changes, fix material issues and report validation and limitations.

## Validation record
- 16 report tests passed (query/access, export workbook, server-rendered page and unified print template).
- `npm run typecheck` passed against application source.
- ESLint: no errors; the existing Shell has three warnings (existing any/useMemo dependencies).
- Next production compilation succeeded. The full build then failed typechecking unrelated existing `scratch/scenarios/chronic-import.scenario.ts`, `scratch/scenarios/dispense-notify.scenario.ts` and `tests/integration/pharmacy-limits.integration.test.ts`; these files were not changed.
- Independent read-only review found no confirmed critical/important issue. Live database stress limits were not verified.
- Browser PDF verification with 24 synthetic long-name movements produced exactly 2 A4 landscape pages, 12 rows and both logo images on each page. First/final sheets were visually inspected; final totals/signatures fit on the full final sheet. The initial 15-row template overflowed signatures; reducing to 12 fixed the observed case.
- The report implementation is read-only and adds no database migration. No deployment was performed.
- Pre-push full suite: 45 files passed, 3 integration files failed (company-scope test database guard, existing family-import unique constraint and rollback archive identity mismatch); 226 tests passed, 2 failed and 3 skipped. These integration files were not modified by this feature.
