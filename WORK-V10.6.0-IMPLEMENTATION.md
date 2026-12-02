# V10.6.0 modernization implementation track

Depends on the verified and accepted storage hotfix PR #11. No production release or migration from this branch. Existing app, package and workspace remain. 

AP2: standalone transactional IndexedDB adapter, per-year revision comparison, exact migration snapshot, idempotent restart, atomic all-year import. It does NOT remove localStorage or integrate with the existing synchronous save() callers. Integration must await transaction completion in every booking, timer, year-switch, reservation and sync path; fail closed on corrupt records, test Android WebView and export/restore. IDB transaction completion is the success boundary; strict durability requested.

AP3: proposed restriction of empty unused old receipt table and backup grants; indexes. Actual deployment requires verified compatibility and separately approved migration. Real device status remains 1/4 approved; do not infer identity of others. For final cutover preserve every workspace (25 observed), remove legacy read and write for the target only after all four authorized devices verified, ensure other workspaces remain unaffected, and lift reservation lock only when no public read route for target remains. No customer data during legacy access.

AP4: pure delta planning prototype (no live server calls); explicit insert, patch, delete and ordering operations, unchanged photo omitted. Server needs idempotent atomic compare-and-swap application with stock constraints and complete schema semantics before use. Current full snapshot remains authoritative.

AP5: preserve existing financial, production and energy logic; run existing tests. No automatic adjustment of historical discrepancies. Add energy historical rate/overnight and cent reconciliation regressions.

AP6: UI2 remains production baseline. Verify existing responsive layout on all six widths and check keyboard/focus. Further modifications only after measured regression.

AP7: synthetic tests only, isolated from production. Run existing tests and new adapter/delta tests. Use Gateway temporary checkout, pinned test packages, no system installation. GitHub CI not a substitute for missing native acceptance.

AP8: after AP1 browser and physical device acceptance, then integrate/verify AP2–6 sequentially; release gate includes all four devices, cloud/phone backups, rollback, private data isolation, native same-origin offline boot. No unapproved production deployment.

Sources for design: MDN IDBDatabase.transaction / IDBTransaction.complete_event, Supabase row-level-security and anonymous sign-ins documentation.

## Additional development changes
AP3: candidate-only authenticated device reporting on sync events or explicit device edits; deduplicated and separate from booking status, no periodic polling. Manual device-list retrieval. AP5: explicit zero energy tariff is valid, historical logged values unchanged. AP6: accessible control labels and numeric keyboard hint on shopping rows. These changes are not in the live storage hotfix.
