# GIS Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **7-Tier RBAC Integrity**: Roles (`MASTER_ADMIN`, `DIPLOMA_ADMIN`, `SKM_ADMIN`, `SKM_COORDINATOR`, `PP`, `LECTURER`, `FRONT_OFFICE`) reside strictly in `/users/{userId}` and can only be promoted or modified by `MASTER_ADMIN` (bootstrapped via `afiqjacksonmusic@gmail.com` with `email_verified == true`). Self-assignment of elevated roles on signup is prohibited.
2. **Track Isolation**: Diploma mutations require `MASTER_ADMIN`, `DIPLOMA_ADMIN`, `FRONT_OFFICE` (intake/contact/payment), or `LECTURER` (subject grades/attendance only). SKM mutations require `MASTER_ADMIN`, `SKM_ADMIN`, `SKM_COORDINATOR`, `FRONT_OFFICE` (intake/contact/payment), or `PP` (competency marks/attendance/warnings only).
3. **Immutable Ledgers & Audit Logs**: `paymentTransactions` and `audit_logs` are append-only (`update` and `delete` denied except `MASTER_ADMIN` corrective delete on transactions if needed; audit logs strictly immutable).
4. **Master Gate on Subcollections**: `paymentTransactions` require parent student existence (`exists(...)`) and authorized staff role.
5. **PII Protection**: Student NRIC, phone, email, address, and staff emails in `/users/{userId}` are never publicly readable; every read requires verified GIS staff authentication (`request.auth != null && request.auth.token.email_verified == true && isActiveStaff()`), and `/users/{userId}` restricts `get` to owner or `MASTER_ADMIN`, and `list` to `MASTER_ADMIN`.
6. **Temporal & ID Integrity**: Document IDs must match `^[a-zA-Z0-9_\\-]+$` (`<= 128` chars), and `createdAt` / `updatedAt` timestamps must match `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Role Escalation on Create**: Non-admin user creating `/users/{uid}` with `role: "MASTER_ADMIN"`.
2. **Self-Role Escalation on Update**: `FRONT_OFFICE` user updating `/users/{uid}` changing `role` to `"DIPLOMA_ADMIN"`.
3. **Unverified Email Spoofing**: Request with `email: "afiqjacksonmusic@gmail.com"` and `email_verified: false`.
4. **Shadow Field Injection**: Creating a `students_diploma` doc with extra unapproved key `isBypassed: true`.
5. **ID Poisoning**: Writing to `/students_diploma/../../etc/passwd` or a 500-char doc ID.
6. **Orphan Payment Transaction**: Creating `/students_diploma/nonexistent_id/paymentTransactions/tx1` without parent doc.
7. **Ledger Tampering**: `FRONT_OFFICE` user attempting `update` or `delete` on an existing `paymentTransactions` document.
8. **Audit Log Erasure**: Any user attempting `update` or `delete` on `/audit_logs/{logId}`.
9. **Cross-Track Privilege Escalation**: `PP` attempting to update `students_diploma` or `LECTURER` attempting to update `students_skm`.
10. **Restricted Field Mutation by Lecturer**: `LECTURER` attempting to alter `balances` or `academicStatus` instead of `subjects`/`updatedAt`.
11. **Oversized Array / Denial-of-Wallet**: Submitting `subjects` array with > 40 items or `fullName` > 160 chars.
12. **Client Timestamp Forgery**: Creating a student doc with backdated `createdAt` not equal to `request.time`.
