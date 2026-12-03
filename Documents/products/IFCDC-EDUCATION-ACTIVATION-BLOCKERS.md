# IFCDC Education Center — activation blockers (feature freeze)

**Status:** Additional education **feature development is frozen.**  
**Freeze SHA:** `95ff14f` (`95ff14f4e3483c022ac3fb2158834ab089031e3f`) — PR **#94**, “Record Education Center 16/16 tests and passing PR 94 CI.”  
**Flag:** `IFCDC_EDUCATION_CENTER_ENABLED` remains **false** (default). **Do not enable** in production, Render, or env.  
**Founder-only preview:** authenticated HQ Founder/owner session may open `/hq/education` **and** `/hq/education/schools/{technology|barbering|cosmetology}` **without** enabling the process flag. Preview and **proposed administrative plans** are **not** activation.  
**Watermark:** three schools **PROPOSED — NOT APPROVED** (Technology, Barbering, Cosmetology).  
**Not production-ready.** **Do not merge, deploy, activate flags, contact agencies, or spend** from this freeze.

**Founder 2026-12-02:** dedicated per-school HQ portals may store **proposed** administrative plans in `hq_edu_admin_plans`. That does **not** lift public enrollment, live tuition, official transcripts, credentials, real student records, PCS, Board license, or ETPL. Flag remains **false**.

**This freeze did not** touch PR **#93**, **AT-30**, production HQ, Barbers, production DB, SAM auto-probe, or checkout dirty branch `aura/se-node-command-audit`.

---

## Identity (existing 501(c)(3) — not school approval)

| Fact | Value | Status |
|---|---|---|
| Legal name | **Imperial Foundation Community Development Center** | Verified formation name |
| Formed | **2015-02-13** | Verified |
| NJ Entity ID | **0400724318** | Verified |
| EIN | **47-3125994** | Verified |
| **2027 NJ annual report** | **Filed 2026-12-02** | **Founder-verified** |
| Business Registration Certificate (**BRC**) | — | **UNVERIFIED** |
| Certified corporate standing / good-standing certificate | — | **UNVERIFIED** |
| **SAM.gov** (Active registration / UEI) | — | **UNVERIFIED** |

The annual report **does not** prove BRC, certified standing, or SAM. It **does not** authorize PCS, Board school licenses, ETPL, public enrollment, or WIOA training-provider status.

---

## Operational priority (after this freeze)

**Shift work to eligible grants for existing IFCDC HR, payroll, general operating (GOS), and programs** as a 501(c)(3) **without** school approval. See `Documents/products/ifcdc-school/09-grants-as-501c3.md` and the grant tables in `PHASE-1-FOUNDER-WORKFLOW.md` / `REGISTRATION-RECOVERY-CHECKLIST.md` (refreshed **2026-12-02**).

**Restricted awards ≠ HQ payroll.** WIOA ITA / ETPL **not claimed.** HQ **never auto-submits.**

---

## Remaining activation blockers

Software tests on this SHA can reject placeholders. They **cannot** independently authenticate a New Jersey license. Activation stays blocked until **all** of the following are true **outside** this PR.

### 1. Independent authentication of **official regulatory instruments** (not nonempty text)

A nonempty string such as `approved`, `license`, `certificate`, `true`, or a binder note is **not** evidence.

Required **per school + campus + program** (not a global flag):

- Issuing authority that is a **real regulator** (e.g. NJDOL PCS Certificate of Approval; NJ State Board of Cosmetology and Hairstyling school license) — not HQ copy.
- License / certificate **ID** from that instrument.
- Official evidence that **identifies the instrument** (file, certificate number, issuing body) after **independent** authentication of the document — not “text present in a field.”
- Real **verification** and **expiration** calendar dates.
- **Founder authorization** on that same school+campus+program row.

**Still missing:** PCS Certificate of Approval; Board school licenses for Barbering and Cosmetology; ETPL listing. Placeholder “approved” is rejected by tests; **no authentic instrument is on file.**

PCS technology approval **would not** cover Barbering or Cosmetology even if obtained.

### 2. **Source-level organizational memory permissions** before **real** student records

Review SIS on this PR is **synthetic only**. Real student records (FERPA / NJ student-record rules) must not enter HQ, AURA organizational memory, grant narratives, or shared dashboards until:

- Source-level permissions exist for **who** may retrieve student facts from memory (role + purpose + school/program scope).
- Memory retrieval **cannot** leak SIS identifiers to finance, grant, or unscoped AURA surfaces.
- Faculty / finance / compliance RBAC remains **stricter** than “HQ staff can see education.”
- Production flag stays **false** until Founder explicitly authorizes **real** records (separate from this freeze).

Tests show RBAC for synthetic codes. That is **not** authorization to ingest real students.

### 3. **Regulatory evidence** vs **operational authorization** in program-level indicators

These are **different** gates. Mixing them is an activation failure.

| Indicator | What it is | What it is **not** |
|---|---|---|
| `IFCDC_EDUCATION_CENTER_ENABLED` | Software process flag (default **false**) | NJ approval, Board license, or ETPL |
| School / campus / program **row exists** | Catalog sketch | Authorization to enroll or advertise as approved |
| Program-level **operational** indicator (schedules, clock-hour module, dashboard) | Internal review UX | Regulatory evidence |
| `official_evidence` + issuing authority + certificate ID + dates | Claimed **regulatory** instrument fields | Authentic unless independently verified against the **official** document |
| `founder_authorized` | Operational Founder gate on that program | Substitute for a Certificate of Approval |
| Global “education enabled” | Process isolation | Never implies all three schools are approved |

Enrollment, live tuition, official transcripts, credentials, and “state approved” copy stay **blocked** until **both** authentic regulatory evidence **and** Founder operational authorization exist **for that school + campus + program**. A global flag **never** activates all schools.

---

## Also still UNVERIFIED (identity / federal / spend)

- BRC PDF and exact legal name on the certificate  
- Certified standing (annual report ≠ standing certificate)  
- SAM **Active** + 12-character UEI (do **not** create a second entity; do **not** type EIN as UEI)  
- Charitable registration / Short Form Standing for NJ solicitations  
- Instructional site, bond, insurance, PCS/Board fees — **not authorized**

---

## Packet paths

| Path | Role |
|---|---|
| This file | Freeze + activation blockers |
| `Documents/products/IFCDC-EDUCATION-WORKFORCE.md` | Isolated module plan; **not production-ready** |
| `Documents/products/ifcdc-school/` | School packet; grants as 501(c)(3) |
| `Documents/products/ifcdc-school/NJ-ANNUAL-REPORT-2027.md` | Founder-verified 2027 AR filed 2026-12-02 |

**AT-30 / PR #93:** not touched.
