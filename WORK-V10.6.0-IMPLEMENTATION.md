# V10.6.0 modernization implementation track

Depends on the verified and accepted storage hotfix PR #11. No V10.6.0 application release from this branch; limited old-table ACL hardening separately verified and applied under AP3. Existing app, package and workspace remain. 

AP2: standalone transactional IndexedDB adapter, per-year revision comparison, exact migration snapshot, idempotent restart, atomic all-year import. It does NOT remove localStorage or integrate with the existing synchronous save() callers. Integration must await transaction completion in every booking, timer, year-switch, reservation and sync path; fail closed on corrupt records, test Android WebView and export/restore. IDB transaction completion is the success boundary; strict durability requested.

AP3: proposed restriction of empty unused old receipt table and backup grants; indexes. The limited old-table hardening was applied after rollback verification; full membership cutover still requires safe device migration. Real device status remains 1/4 approved; do not infer identity of others. For final cutover preserve every workspace (25 observed), remove legacy read and write for the target only after all four authorized devices verified, ensure other workspaces remain unaffected, and lift reservation lock only when no public read route for target remains. No customer data during legacy access.

AP4: pure delta planning prototype (no live server calls); explicit insert, patch, delete and ordering operations, unchanged photo omitted. Server needs idempotent atomic compare-and-swap application with stock constraints and complete schema semantics before use. Current full snapshot remains authoritative.

AP5: preserve existing financial, production and energy logic; run existing tests. No automatic adjustment of historical discrepancies. Add energy historical rate/overnight and cent reconciliation regressions.

AP6: UI2 remains production baseline. Verify existing responsive layout on all six widths and check keyboard/focus. Further modifications only after measured regression.

AP7: synthetic tests only, isolated from production. Run existing tests and new adapter/delta tests. Use Gateway temporary checkout, pinned test packages, no system installation. GitHub CI not a substitute for missing native acceptance.

AP8: after AP1 browser and physical device acceptance, then integrate/verify AP2–6 sequentially; release gate includes all four devices, cloud/phone backups, rollback, private data isolation, native same-origin offline boot. No unapproved production deployment.

Sources for design: MDN IDBDatabase.transaction / IDBTransaction.complete_event, Supabase row-level-security and anonymous sign-ins documentation.

## Additional development changes
AP3: candidate-only authenticated device reporting on sync events or explicit device edits; deduplicated and separate from booking status, no periodic polling. Manual device-list retrieval. AP5: explicit zero energy tariff is valid, historical logged values unchanged. AP6: accessible control labels and numeric keyboard hint on shopping rows. These changes are not in the live storage hotfix.

## Execution report – 02.12.2026
- AP1: exact storage candidate 3f2b9b2 independently tested on existing ARM host: 27/27 Node/PGlite logic and DB tests, 6/6 real Chromium browser tests, including near-quota and mocked server acknowledgement. GitHub Actions did not start. Browser initially lacked shared libraries; temporarily downloaded and extracted in /tmp without sudo or system installation; cleaned up. Separate native PostgreSQL concurrency test not rerun on this host. User authorized AP1–8 execution. PR #11 merged 6da9bc7; Vercel READY, public manifest and page title checked via TinyFish. Current productive version 10.5.6-transition.3. Native device acceptance outstanding.
- AP2: transactional IndexedDB adapter isolated; exact legacy snapshot, per-year revision comparison, restart, large receipt and pending operation. fake-indexeddb and real Chromium tests passed. Actual synchronous save-call integration and same-origin Android fallback still outstanding.
- AP3: old empty receipt table no matching endpoint reference in shipped source. Rollback test passed, then limited ACL hardening migration applied under AP3 execution. Verified no anon/authenticated receipt access, no anon backup access, app_state legacy grant unchanged, 25 live rows unchanged, two new FK indexes. Supabase advisor receipt warning gone. Old workspace access remains; do not activate reservations yet. Device reporting client wired in candidate only; no live reports. 2 registrations / 1 approved at last aggregate check. No identity assumptions.
- AP4: isolated delta planner; synthetic example 2,430,076 bytes -> 178 bytes for a single price change with unchanged large receipt. Not deployed, not real transfer measurement; atomic server-side application and blob migration still needed.
- AP5: prior regression tests and new historical/zero-rate energy test passed; read-only production consistency check found no missing or duplicate IDs in five core arrays. Existing 17-bucket production-history discrepancy remains for factual reconciliation, not corrected.
- AP6: new candidate shopping labels/inputmode, central-device UI; all six sections across six widths passed real Chromium emulation. Native keyboard and full physical-device performance remain open.
- AP7: modernization executable candidate 09f2a4f (31/31 isolated JS tests plus combined source syntax) and ce694c4 (2/2 Chromium tests) passed. Browser emulation is not Android hardware. No production API writes or private test data. Postman not needed for this isolated in-process contract test; actual delta API not yet implemented.
- AP8: immediate hotfix deployed; complete V10.6.0 remains draft PR #12 until integrated/verified. No second application, no new paid resources. Actual handset confirmation and remaining device approvals are external acceptance dependencies.
