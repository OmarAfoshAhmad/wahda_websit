# Facility movement reports

Approved direction: the user confirmed movement reports after the proposed “تقاريري” flow (dates, optional company, current and archived movements, print and Excel without selecting policy documents).

## Approach
Add `/my-reports` for facilities, independent of policy-document selection. Reusing `/transactions` directly would retain its company/service-specific restrictions; exposing the archive alone would retain the document selection the user wants removed. Keep accounting and policy management unchanged.

## Behavior
Show the facility's executed, non-cancelled service movements across every policy period, including legacy movements without a period. Exclude cancellation/settlement bookkeeping entries. Default to the current month in Africa/Tripoli; allow dates and an optional allowed company. Display totals across the whole filtered result, paginate the screen, print the full result and export Excel. Clearly reject oversized print/export results rather than silently truncate. Each query fixes facility ownership from the authenticated session and applies allowed company scope. Respect view_transactions; own-report export follows the existing archive permission model, without granting the generic export_data permission (which the FACILITY role cannot receive). No schema changes.

## Validation
Test facility and company isolation, active and archived records together, invalid/reversed dates, Tripoli boundaries, legacy null companies, totals, pagination, print/export parity and export limits.

## Confirmed print and branding follow-up
Use the established movement-statement style: A4 landscape, repeated branded facility/company/date header, sequential movement numbers, financial totals and signature fields on the final sheet. Both Waha and Waad logos appear on the screen report and every printed sheet, on a white backing for readability in light and dark themes. Print 12 movements per sheet to reserve space for final totals/signatures. Do not display current beneficiary balances as historical balances.

Execution ruling: implement in the existing shared workspace without git metadata changes (the workspace grants read-only access to `.git`); no deployment or database writes are part of this change.
