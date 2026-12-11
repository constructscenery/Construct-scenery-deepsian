# TheOffice Workflow Optimisation — batch 1
Owner approved a separate low-risk workflow release, 11 December 2026.
- MD quick navigation: top-bar search or Ctrl/Cmd+K; favourites and recent modules stored per user/browser, only canonical module paths, no records or credentials. Uses native dialog.
- Dashboard exception links open pending PO tab and pending timesheet status. PO scope remains existing current/completed tabs; timesheet pending applies only to the selected production and week (not the company-wide counter).
- Per-job links open the production, timesheet, purchase order filter and cost report. No financial calculation, approval behaviour, data writes, role policy or schema changes.
- Existing theme/sidebars retained. Existing refresh timestamps and timesheet selection already present.
Before merge: check frontend typecheck and build, inspect Vercel preview; verify on real desktop/mobile with an MD session, pending tabs across scopes, favourite persistence and keyboard focus. No real approvals or writes for testing. Further shared production context, general filter persistence and dirty-form protection need per-module review to avoid stale financial context or blocking saves.

## Data criteria before release
Company-wide exception counts are not selected-job/selected-week counts; labels disclose the scope. Reject mismatched production/week responses, invalidate stale fetches including on scope revisits, clear selection on context changes, show unavailable data instead of false financial zero. Synthetic request-fence and status/scope tests, frontend typecheck/build and full backend regression suite are required. No changes to amount calculations or persisted business records.

## Regression reconciliation
The original full backend run had 7 failing guest-access expectations in quotes/sales, with 956 passing. Existing production role policy has no guest or HOD sales/quotes routes; MD, accountant and coordinator have explicit access. Align these tests to the existing allowlist, retaining positive functional/PDF/comment and token-redaction assertions for all three staff roles, and add negative guest read coverage (no underlying data query). No runtime permission expansion or accounting changes. Separate review: older guest allowances elsewhere and frontend visibility remain outside this release.