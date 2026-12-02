# IFCDC registration correction — investigation brief

**Status:** READ-ONLY INVESTIGATION  
**Date:** 2026-12-02  
**Founder directive:** IRS already **corrected federal records**; **501(c)(3) approved**; **Form 990-N filed and confirmed**. **Do not restart federal registration. Do not create another corporation.** No duplicate filings, payments, or unauthorized submissions.

**This work did not:** log into SAM.gov, IGX, or NJ systems to file; contact agencies; call `api.sam.gov`; create a UEI; file NJ-REG; pay; touch AT-30, PR #93, production HQ, Barbers, production DB, or SAM auto-probe; checkout dirty branch `aura/se-node-command-audit`. Architecture freeze: product docs only.

**Preserve:** original incorporation date, federal tax-exempt status, existing identifiers.  
**Unverified = Unknown.** Not legal advice. **No-submit confirmation: nothing was submitted.**

**Founder-guided next document:** `REGISTRATION-RECOVERY-CHECKLIST.md` (standing, NJ-REG, BRC `IMPE` + Entity ID **0400724318**, SAM/UEI, Grants.gov workspace, IGX; reinstatement costs **Known vs Unknown** — **do not file**; grant refresh). This brief remains the investigation record; the checklist does **not** authorize filings, logins, or payments.

---

## Identifiers to keep (do not replace)

| Identifier | Value | Status this session |
|---|---|---|
| EIN | **47-3125994** | **Verified** (HQ IRS letters + 990-N manage page). **Not** a UEI. |
| Formation legal name | **Imperial Foundation Community Development Center** | **Verified** (HQ formation index). |
| Formation date | **2015-02-13** | **Verified** HQ packet **and** NJ public Entity ID search (Incorporated Date **2/13/2015**). |
| NJ Business Entity ID | **0400724318** | **Verified** HQ formation certification **and** NJ Division of Revenue public name search 2026-12-02. |
| 12-digit BRC Taxpayer ID (form rule) | **473125994000** | Official BRC form: nine-digit FEIN + **`000`** if no suffix. **Not proof** of an existing NJ-REG. |
| SAM Unique Entity ID | **Unknown** | Not invented. HQ env **field names only**. |
| BRC Certificate Number | **Unknown** | Not on file. |

---

## Findings table

| Domain | What is true | What is Unknown | Official / HQ source |
|---|---|---|---|
| **Federal IRS** | EIN **47-3125994**. Letter 947 **2016-01-15**: **IMPERIAL FOUNDATION COMMUNITY DEVELOPMENT CENTER**; 501(c)(3); effective **2015-02-13**. Letter 947 **2025-11-06**: addressee **IFCDC**; 501(c)(3) **509(a)(2)**; effective **2025-10-21**. Founder 990-N manage page: Tax Year **2025**, Organization Name **IFCDC**, Status **Accepted**, Submission ID **10215720262871261465**, Created On **10-14-2026**. Gross receipts 2023–2025 recorded **$0**. **Do not restart Form 1023 / new EIN.** | Continuous exemption **2015–2025** is **not claimed**. TEOS revocation **2018-05-15** / reinstatement **2025-10-15** vs letter effective **2025-10-21**: **unresolved date gap** (HQ). Public TEOS 990-N / Pub 78 rows: last HQ read **2026-10-11 / 2026-10-13** showed **no row** (inconclusive; not noncompliance). Live TEOS HTML fetch this session **timed out**. | HQ `GRANT-READINESS-PACKET-2026-10-11-DRAFT-NOT-SUBMITTED.md`; `FORM-990-N-2025-FOUNDER-RECEIPTS-CONFIRMATION-NOT-FILED.md`; public TEOS landing [apps.irs.gov/app/eos](https://apps.irs.gov/app/eos/). |
| **NJ corporate (DORES)** | Public **Entity ID Search** 2026-12-02 returned **one** row: Business Name **IMPERIAL FOUNDATION COMMUNITY DEVELOPMENT CENTER A NJ NONPROFIT CORPORATION**; Entity Id **0400724318**; Type **NP** (abbr. **Domestic Non-Profit Corporation**); City **Neptune**; Incorporated Date **2/13/2015**. Matches HQ formation certification #135220076. **This is the same entity. Do not form a second one.** | **Active / Revoked / Voided standing:** **Unknown** (name-search table does **not** print standing). **Annual-report compliance:** **Unknown**. Registered-office city **Neptune** vs 2025 IRS mailing **Asbury Park Suite 28**: **Unknown** which address is current RA. | Official search: [Entity ID Search](https://www.njportal.com/DOR/BusinessNameSearch/Search/EntityId). Browse is free ([standcert.shtml](https://www.nj.gov/treasury/revenue/standcert.shtml)). HQ formation PDF (outside git). |
| **NJ tax / BRC / NJ-REG** | **Formation ≠ NJ-REG ≠ BRC.** Official sequence: certificate of formation/authorization, **then** Form **NJ-REG**, **then** BRC for public contracting / State grants ([gettingregistered.shtml](https://www.nj.gov/treasury/revenue/gettingregistered.shtml), last updated **2026-07-01**). BRC reprint is **free** if already registered ([DCA FAQ](https://www.nj.gov/dca/lgs/faqs/busregis/business_registration_faq.html); [BRC login](https://www1.state.nj.us/TYTR_BRC/jsp/BRCLoginJsp.jsp)). HQ: BRC file **not found** (2026-10-11). Nonprofits may still need tax registration; Treasury says they are **not** subject to public-contract **proof** of BRC — **PCS still lists BRC as an exhibit**. | Whether **NJ-REG already exists** vs **reprint mismatch**: **Unknown**. Exact name printed on a BRC: **Unknown**. | [busregcert.shtml](https://www.nj.gov/treasury/revenue/busregcert.shtml) (updated **2025-04-23**); HQ `GRANT-READINESS-CHECKLIST-2026-10-11.md`. |
| **NJ annual report / standing** | N.J.S.A. **15A:4-5**: domestic nonprofit files an annual report; **two consecutive years** of nonfiling can **revoke** the certificate after Treasurer demand. Taxation FAQ: Corporate Filing Unit sends the form to the **registered agent**; two consecutive missed years generally **revoke the charter**. Reinstatement is on the **existing** entity (corp ID + original formation month/year) ([reinstate.shtml](https://www.nj.gov/treasury/revenue/reinstate.shtml)). Official fee table: domestic nonprofit reinstatement **$150** + current annual report **$30** ([reinstatefees.shtml](https://www.nj.gov/treasury/revenue/reinstatefees.shtml)). Business.NJ.gov: two missed reports **may invalidate the BRC**. Certified standing: **$25** ([standcert.shtml](https://www.nj.gov/treasury/revenue/standcert.shtml); fees page updated **2026-07-01**). **Founder-verified:** **2027** New Jersey annual report **successfully filed December 2, 2026**. | **Certified corporate standing / Active certificate:** **UNVERIFIED** (annual report filing is **not** that certificate). **BRC:** **UNVERIFIED**. **SAM:** **UNVERIFIED**. Charitable registration / Short Form Standing: **Unknown — not found** in HQ (separate from BRC). | [taxation/rsb100.shtml](https://www.nj.gov/treasury/taxation/rsb100.shtml) (updated **2026-12-01**); [account.business.nj.gov/filings/annual-report](https://account.business.nj.gov/filings/annual-report); HQ grant-readiness checklist. |
| **SAM.gov** | Public landing: [Entity Information](https://sam.gov/content/entity-information). This session: Entities-domain keyword search for the formation name showed **“Sign in to Access Full Features”** and **no public entity card**. **Check Entity Status** requires a role. **Do not** click **Get Started** / new entity. **Do not** create a duplicate UEI. UEI is **12-character alphanumeric**; EIN **47-3125994** must not be typed as UEI. DUNS retired. GSA: **Inactive** = not renewed in a year; **UEI remains**. **ID Assigned** = UEI only, no full registration. | SAM **Active** status: **Unknown**. UEI **value**: **Unknown**. Opt-out / hidden / never-registered / name mismatch: **Unknown**. | SAM.gov Entity Information; [GSA validation FAQ 2022-09-14](https://www.gsa.gov/system/files/Stakeholder_Forum_-_FAQs_Validation_-_Sept_14,_2022.pdf). This work **did not** call `api.sam.gov`. |
| **NJDOL IGX** | Official AO signup: [njdol.intelligrants.com](https://njdol.intelligrants.com/); [IGX instructions PDF](https://nj.gov/labor/labormarketinformation/assets/PDFs/coei/ETPL/IGXinstructions.pdf) (up to **3 days**). FAQ: do **not** register multiple times. Exact error string “verified UEI not found / rejected” is **not printed** in the official IGX PDFs fetched 2026-12-02. Analogous federal matcher (FAC): wrong UEI; entity **not currently active** in SAM.gov; SAM **hasn’t finished processing**. | Whether IGX already holds an IFCDC org / AO: **Unknown**. Whether a Founder-entered UEI was rejected: **Unknown** (not confirmed in HQ source). | [IGX FAQ PDF](https://www.nj.gov/labor/labormarketinformation/assets/PDFs/coei/IGX%20FREQUENTLY%20ASKED%20QUESTIONS%20(FAQ)%20GUIDE.pdf); [FAC SAM not-listed](https://support.fac.gov/hc/en-us/articles/42499291954573-Why-does-the-system-say-my-entity-isn-t-listed-in-SAM-gov). |

**Federal ↔ NJ sync:** Federal EIN/name/exemption live on IRS letters and the Founder’s 990-N **Accepted** row. NJ **corporate** public record still shows the **2015** Center nonprofit under **0400724318**. That is **identifier alignment** (same org), **not** proof that NJ **tax** (NJ-REG/BRC) or **annual-report standing** has been updated to match the 2025 IRS correction. Those NJ layers remain **Unknown** until Founder reprint / standing certificate.

Third-party aggregators (Netstate, EIN scrapers, GovCB) are **not** official standing or UEI. **Not used as facts.**

---

## BRC retrieval failure — official causes (ranked)

Reprint form (required **Name Control** + **either** 12-digit Taxpayer ID **or** 10-digit Entity ID): [TYTR_BRC](https://www1.state.nj.us/TYTR_BRC/jsp/BRCLoginJsp.jsp). Certificate Number **validates** an existing BRC; it does **not** generate one.

| Likely cause | Official mechanism | IFCDC application |
|---|---|---|
| **1. Name Control mismatch** | First **four** characters of **business or trade name**; no spaces/slashes; `&` and `-` allowed; pad with hyphens if shorter than four. | Formation / NJ browse name starts **IMPERIAL…** → control **IMPE**. If the **tax** registration used **IFCDC**, control is **IFCD**. HQ “Corporation” string is **not** the formation name; if someone used it, first four are still **IMPE**. **Which control is on file: Unknown.** |
| **2. NJ-REG never completed (vs failed reprint)** | BRC exists only **after** NJ-REG. Formation certificate alone does **not** print a BRC. | HQ has formation; **no BRC file**. A “not found” reprint is **not** proof NJ-REG is missing **or** present. **Do not file NJ-REG from this brief.** |
| **3. Taxpayer ID format** | Must be **twelve** digits: FEIN nine + **`000`** (or a real three-digit suffix). No dashes. | Correct padding of HQ EIN is **473125994000**. Nine-digit **473125994** or dashed **47-3125994** is an official **format fail**, not a new EIN. |
| **4. Entity ID format** | Ten digits **including leading zeros**. | Use **0400724318**, not **400724318**. |
| **5. Legal-name / trade-name mismatch** | Reprint matches the name **on the tax registration**, which may be Center, **IFCDC**, or (incorrectly) Corporation. NJ browse concatenates **A NJ NONPROFIT CORPORATION** as **entity type**, not a different corp. | Center vs IFCDC vs Corporation is documented in `02-legal-name.md`. **Do not file a name change from this packet.** |
| **6. Expired / revoked standing** | Two missed annual reports can revoke the charter and **may invalidate the BRC** (Business.NJ.gov). | Standing **Unknown**. If revoked: **reinstate the same entity** (ID **0400724318**, formed **02/2015**). **Do not incorporate again.** |

**Most likely (not confirmed):** reprint **Name Control** / **12-digit FEIN** error **or** NJ-REG never finished — HQ cannot distinguish those two without a Founder reprint attempt. **Least justified without standing data:** inventing revocation.

---

## IGX rejection of a verified UEI — official mismatch classes

Treat as **likely matcher failures**, not a confirmed IGX bug (string not in IGX PDFs).

| Cause | Why a matcher fails | Founder-only check (later) |
|---|---|---|
| Not **Active** in SAM | FAC: “not currently active in SAM.gov.” GSA: Inactive still has a UEI; ID Assigned is UEI **without** registration. Downstream systems often require **Active Registration**. | Entity workspace: **Active** vs Inactive / ID Assigned / WIP / Submitted. |
| Wrong identifier | EIN, CAGE, retired **DUNS**, spaces, OCR. UEI is **12-character alphanumeric**. | Paste UEI only. Never EIN **47-3125994**. |
| Legal name / EIN / address ≠ NJ | GSA uniqueness = legal name **and** physical address. P.O. Box is **not** a SAM physical address. NJ browse name includes the nonprofit-corporation **type** line. | Align SAM legal business name to **existing** IFCDC entity + BRC; **do not** open a second SAM record. |
| SAM processing lag | FAC: “SAM.gov hasn’t finished processing a recent registration or update.” | Wait until SAM shows **Active**; retry IGX. **Do not** create another entity. |
| Public / HQ empty | Opt-out hides public cards. HQ `SAM_GOV_UEI` / `IFCDC_SAM_UEI` **Not set** is **not** proof SAM lacks the entity. | Entity Administrator view; then copy UEI into IGX. |
| Duplicate IGX users | IGX FAQ: do **not** register multiple times. | One AO on the **existing** school org. |

---

## Administrative restrictions (who may act)

| Actor | Allowed from this investigation | Forbidden |
|---|---|---|
| **Aura / HQ agents** | Read-only docs; public pages; this brief. | Login to SAM / IGX / NJ **to file**; `api.sam.gov`; agency contact; new corp; new EIN; new UEI; payments; AT-30 / PR #93 / prod HQ / Barbers / prod DB / SAM auto-probe. |
| **Founder** | Only person authorized to **log in** to BRC reprint, NJ annual-report / reinstatement (if needed), SAM Entity Administrator, and IGX AO. | Second corporation, second EIN, second SAM entity, restarting federal 1023, paying or submitting **without** a later Founder authorization. |
| **Counsel** | Name-string conflicts if BRC ≠ formation ≠ SAM. | Not engaged by this packet. |

---

## Recommended Founder-only steps (no second entity)

Order is **lookup → same-entity repair**. **Stop** if a screen offers **new** formation, **new** EIN, or **Get Started** as a **new** SAM entity.

1. **BRC reprint (free)** — Founder at [TYTR_BRC](https://www1.state.nj.us/TYTR_BRC/jsp/BRCLoginJsp.jsp). Name Control **IMPE** (then **IFCD** if not found) + **473125994000** **or** Entity ID **0400724318**. Save PDF. **Do not file NJ-REG** unless counsel confirms the account **never** existed. **Do not call** Client Registration from this brief.
2. **Read the exact BRC name.** Use that string on later PCS/IGX drafts (`02-legal-name.md` D1). If it conflicts with Center / IFCDC / Corporation: **stop**; counsel; **no** name-change filing from this packet.
3. **Corporate standing** — Free name browse already confirms **0400724318**. **Active/Revoked** still **Unknown**. Paid Short/Long Form Standing (**$25**) or annual-report portal: **Founder authorization** only. If revoked: [reinstate.shtml](https://www.nj.gov/treasury/revenue/reinstate.shtml) using **this** corp ID and formation **02/2015** — **not** a new charter.
4. **SAM.gov** — Founder public/sign-in search: [Entity Information](https://sam.gov/content/entity-information) → domain **Entities** (not Exclusions). Keyword: legal name **and/or** known 12-character UEI. Tick **Active, Inactive, and ID Assigned** so a lapsed record is not missed. **If the entity already exists: request Entity Administrator on that record; renew to Active.** If SAM says entity exists: **stop** new registration. **Do not type EIN as UEI.**
5. **IGX** — After SAM shows **Active**, Founder AO at [njdol.intelligrants.com](https://njdol.intelligrants.com/). Paste the **12-character UEI** only. If matcher fails, wait for SAM processing; **do not** register a second IGX org or a second SAM entity. **No SAVE & SUBMIT / fee** from this brief.
6. **Federal** — Keep EIN **47-3125994** and 2015 formation. **No** new 1023, **no** new EIN, **no** “re-register” the 501(c)(3).

---

## What Aura / HQ already stores (read-only)

| Store | Contents | Gap |
|---|---|---|
| Grant-readiness library (outside git) | Formation **2015-02-13** PDF; entity **0400724318**; IRS Letter 947 **2016-01-15** and **2025-11-06** | Bylaws file, Form 1023 file, BRC PDF |
| `FORM-990-N-2025-FOUNDER-RECEIPTS-CONFIRMATION-NOT-FILED.md` | 990-N **Accepted**; EIN; **IFCDC** name on manage page; $0 receipts | Not a PCS financial package |
| School packet `01`–`03`, `PHASE-1-FOUNDER-WORKFLOW.md` | PCS map; name conflict; SAM/IGX likely causes; BRC URLs | Standing/UEI not invented |
| HQ Grant Center | Lifecycle **never auto-submits**; Founder portal confirm. KB still lists UEI/SAM among blockers (`GRANT-PRODUCTION-LIFECYCLE.md`). | Production UEI **Unknown** |
| Env **field names only** (values **not read**; no secrets) | `SAM_GOV_UEI`, `IFCDC_SAM_UEI`, `SAM_GOV_API_KEY` (do not probe) | Configured UEI **Unknown** |
| `IFCDC_ORG_PROFILE.legalName` | Prints **Corporation** | Software inconsistency; **not** formation |

---

## No-submit confirmation

**Nothing was filed, paid, emailed to an agency, or posted to SAM / IGX / NJ-REG / annual report / TEOS accounts.** Public NJ Entity ID **browse** and a SAM.gov **unsigned** Entities search were used only as lookups. Dirty branch `aura/se-node-command-audit` was **not** checked out.
