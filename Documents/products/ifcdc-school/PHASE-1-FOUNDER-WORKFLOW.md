# Phase 1 — Founder workflow (institutional readiness)

**Status:** PRE-APPLICATION / FOUNDER-GUIDED ONLY  
**Watermark:** **PROPOSED — NOT APPROVED**  
**Fetched:** 2026-12-02 (grant table **re-fetched** same day after Education freeze `95ff14f`)  
**Spend:** **no additional spending** from this file. **Do not** pay, submit, change legal name, lease, buy insurance/bonds, or contact agencies. **Do not** log into SAM.gov, IGX, or NJ systems from this work. **Do not** call `api.sam.gov`. Unverified = **Unknown**. Not legal advice.

**This work did not** touch AT-30, PR #93, production HQ, Barbers, production DB, SAM auto-probe, merge/deploy, or checkout dirty branch `aura/se-node-command-audit`. Architecture freeze: product docs only.

**Verified facts used (already in HQ packet; not re-invented):** EIN **47-3125994**; IRS Letter 947 **2025-11-06** / effective **2025-10-21**; formation **2015-02-13** **Imperial Foundation Community Development Center**; mailing **1215 Springwood Ave Suite 28, Asbury Park, NJ 07712**; PCS fee **$1,150** (regulation text); tuition bond **face $20,000**; CIP proposals already in `05-proposed-programs.md`.

---

## 1. BRC retrieval (Founder does it)

Official purpose of a **Business Registration Certificate** (Division of Revenue): public-contracting proof of registration and certain contractor rules — [busregcert.shtml](https://www.nj.gov/treasury/revenue/busregcert.shtml) (page last updated **2025-04-23**; fetched 2026-12-02). PCS packet still requires a BRC showing the **exact school name**. IFCDC BRC file: **Unknown — not found** (`02-legal-name.md`).

### Current official URLs (fetched 2026-12-02)

| What | Official URL | Fee as stated |
|---|---|---|
| Online **reprint / proof of registration** (Name Control + FEIN or 10-digit entity ID) | [https://www1.state.nj.us/TYTR_BRC/jsp/BRCLoginJsp.jsp](https://www1.state.nj.us/TYTR_BRC/jsp/BRCLoginJsp.jsp) | DCA FAQ: Online Proof of Registration is **free of charge**; print as often as needed ([business_registration_faq.html](https://www.nj.gov/dca/lgs/faqs/busregis/business_registration_faq.html)). **This packet does not authorize calling** Client Registration. |
| Division of Revenue BRC explainer | [https://www.nj.gov/treasury/revenue/busregcert.shtml](https://www.nj.gov/treasury/revenue/busregcert.shtml) | Online certificate if already registered. **Do not file Form NJ-REG** from this packet. |
| Public **business name / 10-digit entity ID browse** (not a BRC) | [Business Records Service](https://www.njportal.com/DOR/businessrecords/Default.aspx); [Entity ID search](https://www.njportal.com/DOR/BusinessNameSearch/Search/EntityId) | Standing-certificate page: browse names/10-digit IDs **online free of charge** ([standcert.shtml](https://www.nj.gov/treasury/revenue/standcert.shtml)). |
| **Short/long form Standing** (PCS packet alternative to Good Standing) | Same portal / [standcert.shtml](https://www.nj.gov/treasury/revenue/standcert.shtml) | **$25.00** each corporate/nonprofit standing certificate ([fees.shtml](https://www.nj.gov/treasury/revenue/fees.shtml), last updated **2026-07-01**). Status report **$5.00** + **$1.25** online convenience fee. **Founder authorization required — not “complete without spending.”** |
| Update BRC / registry (name or location change) | [https://account.business.nj.gov/actions/registry-update-brc-amendment](https://account.business.nj.gov/actions/registry-update-brc-amendment) | **Do not update or amend** from this packet. |

### Founder steps (no agent login)

1. Open the **On-Line BRC Service** (table above).  
2. **Name Control (required):** first **four** characters of the business or trade name; no spaces/slashes; ampersand `&` and hyphen `-` allowed; pad with hyphens if shorter than four. For formation name **Imperial Foundation Community Development Center**, the control **as the form describes it** is the first four letters of the name used on the registration (**IMPE** if the registered name starts with Imperial). If the account is under **IFCDC**, try that string’s first four. **Which control works: Unknown until Founder runs the inquiry.**  
3. **Taxpayer ID:** twelve digits = EIN nine digits **+ `000`** (or a three-digit suffix if one exists). HQ EIN → **`473125994000`**. No dashes.  
4. **Or** 10-digit **Business Entity ID** (corporations/LLCs/LPs), including leading zeros — **Unknown** until name search.  
5. If registered, **print/save PDF**. That printout is official proof per DCA FAQ.  
6. If **not found:** **Unknown** whether NJ-REG was never completed vs name-control mismatch. **Do not file NJ-REG, do not call agencies, do not pay** from this packet.  
7. **Certificate Number** field only **validates** an existing BRC; it does not generate a new one.

**Nonprofit note (Treasury page):** nonprofits “may be required to register for tax purposes, but are not subject to the proof of registration requirement when contracting with public agencies.” **PCS still lists BRC as an application exhibit.** Founder + counsel reconcile that; this packet does not skip the exhibit.

---

## 2. Legal name reconciliation (no filing)

**Do not file a name change, alternate name, or amendment.**

| Source | String | Status |
|---|---|---|
| NJ formation **2015-02-13** | **Imperial Foundation Community Development Center** | **Verified** in HQ grant-readiness index. Entity-type line “A NJ NONPROFIT CORPORATION” is **not** the name “Corporation.” |
| IRS Letter 947 **2016-01-15** | **IMPERIAL FOUNDATION COMMUNITY DEVELOPMENT CENTER**; EIN **47-3125994** | **Verified** (same packet). |
| IRS Letter 947 **2025-11-06** | Addressee **IFCDC** only; EIN **47-3125994**; 501(c)(3) **509(a)(2)**; effective **2025-10-21**; Suite 28 | **Verified.** Does **not** print Center or Corporation. |
| HQ software `IFCDC_ORG_PROFILE.legalName` | Imperial Foundation Community Development **Corporation** (IFCDC) | Software profile — **not** a formation certificate. |
| SAM.gov legal business name | **Unknown** until Founder public search / Entity Administrator | This work did not search or log in. |
| NJ BRC exact name | **Unknown** | Not on file. |
| February 2015 Bylaws **file** | **Unknown — file not found** | |

### Founder decision tree (D1) — no filing

1. Retrieve BRC (§1). Read the **exact** legal name printed.  
2. **Default for future PCS/IGX drafts (not a filing):** match **legal formation name** (**Center**) **unless the BRC prints a different exact school/entity name.**  
3. If BRC = formation **Center**: use that string everywhere (catalog, bond later, IGX, SAM alignment). HQ “Corporation” stays a **software inconsistency**, not a legal change.  
4. If BRC = **Corporation** or another string: **stop.** Counsel. **Do not** file a name change from this packet. **Do not** create a second SAM entity.  
5. If BRC = **IFCDC** only: **Unknown** whether that is a trade name vs legal name. Counsel.  
6. School **DBA** different from entity: **Unknown.** Packet requires BRC name throughout (N.J.A.C. 12:41-2.2(b)6).  
7. **2025 IRS “IFCDC”** does not override formation; it is an addressee abbreviation on that letter.

**D1 remains open.** See `FOUNDER-DECISIONS.md`.

---

## 3. SAM / UEI verify without a duplicate entity

**Do not create a new SAM entity. Do not use `api.sam.gov`. Do not log in from this work.** SAM.gov is free ([sam.gov](https://sam.gov/content/home)).

### Public Entity Information search (Founder)

Official landing: [Entity Information](https://sam.gov/content/entity-information) — domain dropdown **Entity Information** → classification **Entities** (not Exclusions). Keyword: legal name **and/or** 12-character UEI **if already known**. **Do not type EIN 47-3125994 as a UEI.**

Direct search UI (Entity Information domain): [sam.gov/search](https://sam.gov/search/?index=ei&page=1&pageSize=25&sfm=ALL&sfm=true&sort=-relevance) — Founder selects **Entities**.

**Publicly viewable records** (GSA Entity Registration Checklist, Nov 2024): record **status**, **legal business name**, and **physical address**. P.O. Box is **not** a SAM physical address.

If **no public hit:** **Unknown** — opt-out/legacy hidden record, never registered, name mismatch, or processing lag. **Not proof** the entity does not exist. **Do not** click “Get Started” / new entity. Entity Administrator role on the **existing** record only (DOE SAM Registration User Guide: if entity already exists, **stop** and request a role).

**Check Entity Status** on SAM.gov is **not** a public lookup; it requires a role (same checklist). Founder login only, later.

### Status labels (GSA stakeholder FAQ 2022-09-14)

| Status | Official meaning | IGX implication (likely, not a confirmed IGX bug) |
|---|---|---|
| **Active Registration** | Passed required processing/validations; renew each year | Matcher most likely to succeed |
| **Inactive Registration** | Not renewed within a year; **UEI remains and does not expire** | Downstream “not found” / not Active is common |
| **ID Assigned** | Validated; **UEI only; no registration** | Often fails systems that require full registration |
| **Work in Progress** | Draft registration not completed | Not Active |
| **Submitted** | Pending TIN/CAGE | Not Active yet |
| **Pending ID Assignment** | Validation in process; no UEI yet | Do not start a second entity |

GSA data dictionary also codes **Expired** (`E`) separately from Inactive in some extracts. Workspace language for a lapsed registration is **Inactive**. Treat “Expired” on a public card as **not Active**.

### Likely causes of IGX “UEI not found”

Official IGX PDFs fetched 2026-12-02 **do not print** that exact error string. Treat as **unconfirmed IGX wording**. Likely matcher failures (same as `03-sam-uei-igx.md`): no **Active** registration; ID Assigned only; EIN/CAGE/DUNS/spaces typed; legal name/address ≠ IGX/BRC; processing lag; HQ env empty.

### HQ env **field names only** (values not read; no secrets)

- `SAM_GOV_UEI`  
- `IFCDC_SAM_UEI`  
- Placeholders in `Apps/IMPERIAL-FOUNDATION-CDC/.env.example`  
- Also referenced: `SAM_GOV_API_KEY` (Integrations Hub) — **do not use; no auto-probe this session.**

**Configured production UEI: Unknown.**

---

## 4. IGX Authorized Official — Founder steps only

**Do not create an account from this work. Founder-only.** Login URL: [https://njdol.intelligrants.com/](https://njdol.intelligrants.com/)

Official sources (fetched 2026-12-02):

- [IGX registration instructions PDF](https://nj.gov/labor/labormarketinformation/assets/PDFs/coei/ETPL/IGXinstructions.pdf)  
- [My Career NJ — Training Provider Resources](https://mycareer.nj.gov/training-provider-resources)  
- [IGX Training Provider Manual (2024-08)](https://nj.gov/labor/labormarketinformation/assets/PDFs/coei/NJDOL_%20ORI%20-%20COEI%20IGX%20Training%20Provider%20Manual%20(V.1)%20202408.pdf)  
- [IGX FAQ PDF](https://www.nj.gov/labor/labormarketinformation/assets/PDFs/coei/IGX%20FREQUENTLY%20ASKED%20QUESTIONS%20(FAQ)%20GUIDE.pdf)

### Process as published (Founder later)

1. Go to `https://njdol.intelligrants.com/`  
2. Below login: **“New User? Click here”**  
3. Register the **school/organization**; username + password; submit.  
4. On-screen: processing up to **3 days** (instructions) / **3 business days** (manual).  
5. Automated email when complete. Then login (MFA may send a phone code).  
6. After approval, registrant is **Authorized Official (AO)** and may add users. FAQ: **only AOs add users**; **Authorized Administrators cannot sign** for the organization.  
7. FAQ: **do not register multiple times** if trouble — duplicates must be purged. **Do not** submit multiple applications for the same action.

**This packet does not authorize** SAVE & SUBMIT, fee payment, or PCS initial. Payment channel (IGX vs mailed $1,150 check): **Unknown which controls 2026** (`08-startup-budget.md`).

**ETPL / WIOA:** after PCS. Official: Initial PCS **includes** ETPL. IFCDC other-agency school license: **Unknown / not found**.

---

## 5. Eight programs vs verified NJ occupational demand

**All eight programs remain PROPOSED — NOT APPROVED.** Not ETPL. Not job guarantees. **Placement rates: none.** Instructor qualifications for every program: N.J.A.C. **6A:19-7.5(c)5ii** — HS/GED **and** accredited-college **curriculum and instruction** course **and** one of paths (A)–(G) in `05-proposed-programs.md`. Named instructors: **Unknown**. Hours: **proposed ranges only**.

### NJ LWD 2024–2034 statewide SOC (parsed this session)

Official page: [Industry and Occupational Employment Projections](https://www.nj.gov/labor/labormarketinformation/employment-wages/industry-occupational-projections/) (supersedes prior releases). Workbook: [2024-2034 Occupational Employment Projections Reports.xlsx](https://www.nj.gov/labor/labormarketinformation/assets/PDFs/employ/indoccpj/2024-2034%20Occupational%20Employment%20Projections%20Reports.xlsx) — sheet **Detailed Occs**, New Jersey 2024–2034. **Percent change below is derived from published 2024 and 2034 employment counts** (numeric “Percent” column in the file did not consistently equal change/2024; do not invent a second percent).

| Proposed program | Proposed SOC | 2024 emp. | 2034 proj. | Derived % | Annual openings | Typical education (workbook) | 2025 NJ Demand List? |
|---|---|---|---|---|---|---|---|
| 1 AI | **15-2051** Data Scientists | 6,000 | 7,650 | **+27.5%** | 530 | Bachelor’s | **Yes** (28.3% on 2022–32 list) |
| 1 AI (weak PCS fit) | 15-1221 Research Scientists | 1,150 | 1,250 | +8.7% | 80 | **Master’s** | Not used as primary |
| 2 Software Engineering | **15-1252** Software Developers | 56,800 | 62,100 | **+9.3%** | **3,410** | Bachelor’s | **Yes** |
| 2 | **15-1253** QA Analysts/Testers | 6,800 | 7,100 | +4.4% | 420 | Bachelor’s | **Yes** |
| 3 Website/Mobile | **15-1254** Web Developers | 2,450 | 2,550 | +4.1% | 150 | Bachelor’s | **Yes** |
| 3 | **15-1255** Web/Digital Interface Designers | 2,750 | 2,850 | +3.6% | 180 | Bachelor’s | **Yes** |
| 4 Cybersecurity | **15-1212** Information Security Analysts | 4,750 | 5,850 | **+23.2%** | 390 | Bachelor’s; &lt;5 yrs exp. | **Yes** |
| 5 Information Technology | **15-1232** Computer User Support | 20,300 | 19,050 | **−6.2%** | 1,060 | Some college, no degree | **Not on 2025 Demand List** |
| 5 | **15-1231** Network Support | 4,600 | 4,450 | **−3.3%** | 260 | Associate’s | **Not on 2025 Demand List** |
| 6 AI Agents | **15-2051** (same as program 1) | — | — | — | — | — | CIP **11.0102 duplicated** |
| 7 Digital Media | **27-1014** Special Effects Artists/Animators | 450 | 400 | **−11.1%** | 40 | Bachelor’s | **Not on 2025 Demand List** |
| 7 | **27-1024** Graphic Designers | 7,250 | 7,450 | +2.8% | 550 | Bachelor’s | **Not on 2025 Demand List** |
| 8 Entrepreneurship | **11-1021** Gen. & Operations Managers | 65,950 | 68,600 | +4.0% | 5,460 | Bachelor’s; **5+ years** | Weak occupational match for a short PCS |

Statewide all occupations: 4,608,150 → 4,795,400 (**+4.1%** derived). Computer support **decline** is published in this workbook (aligned with national BLS OOH decline for the group).

**2025 Labor Demand Occupations List** (ITA-relevant later; **not** a reason to apply for WIOA now): [PDF](https://www.nj.gov/labor/career-services/assets/PDFs/NJ%20DOL_Demand_Occupations_List_Effective_%20July%201%202025.pdf); machine table [demandoccupationslist.txt](https://nj.gov/labor/career-services/data/DataTables/demandoccupationslist.txt). Methodology: employment **>2,000** and 2022–32 growth **≥ statewide 4.8%**. List **does not** include 15-1232/15-1231.

### Startup intensity (qualitative only — **Unknown $**)

No official NJDOE/NJDOL **equipment dollar lists** for these CIPs in HQ. **Do not invent costs.**

| Intensity (unverified dollars) | Programs (proposed) |
|---|---|
| **Low** (laptop/cloud classroom; no dedicated hardware bench claimed) | Website/Mobile; Technology Entrepreneurship; AI / AI Agents **if** software-only; Software Engineering **if** no dedicated lab claimed |
| **Medium** | Information Technology if a hardware bench is claimed; AI if GPU/cloud subscriptions are required (cost **Unknown**) |
| **High** | Cybersecurity **if** a dedicated range/lab is claimed; Digital Media (cameras/workstations per CIP) |

Cloud, C&I course tuition, lease, and bond premium can dominate “laptop-only.” **Low lab ≠ low total startup.**

---

## 6. Three strongest for cost-effective **initial** launch

**Ranking uses verified NJ 2024–2034 SOC (parsed) + qualitative startup intensity. Not MALP. Not placement. Not a recommendation to apply.**

| Rank | Program | Why (verified + qualitative) | Caveats |
|---|---|---|---|
| **1** | **Website and Mobile Application Development** (**PROPOSED**) | On 2025 Demand List; 2024–34 employment **up**; **low** lab intensity if software-only | Typical education bachelor’s; openings smaller (150–180/yr) |
| **2** | **Software Engineering** (**PROPOSED**) | Largest mapped **openings (3,410/yr)** and employment base; Demand List; **low–medium** if laptop classroom | CIP 14.0903 is engineering-heavy; Founder may prefer CIP 11.0201; bachelor’s typical |
| **3** | **Artificial Intelligence** mapped to **15-2051** (**PROPOSED**) | Highest mapped **derived growth (+27.5%)**; Demand List; **low–medium** laptop/cloud | Do **not** use 15-1221 as the occupational objective (master’s). Merge or retitle vs program 6 (duplicate CIP 11.0102) |

**Cybersecurity** has strong NJ growth (**+23.2%**) but **higher** qualitative intensity **if** a range is claimed — not ranked in the initial **cost-effective** three. **Information Technology (support)** has replacement openings but **negative** NJ 2024–34 employment and is **off** the 2025 Demand List. **Digital media / entrepreneurship:** weak or negative occupation fit and/or PCS occupational-purpose **Unknown**.

NJ SOC **was parsed** this session — ranking is **not** “provisional on national BLS only.” National BLS still cautions typical **bachelor’s** entry for several titles; a PCS certificate is **not** that credential.

---

## 7. Actual **open** grants (501(c)(3) **without** school approval)

**Education freeze:** PR **#94** SHA **`95ff14f`**. **Operational priority:** existing IFCDC **HR / payroll / GOS / programs**, not school activation. Full table: `09-grants-as-501c3.md`. Blockers: `Documents/products/IFCDC-EDUCATION-ACTIVATION-BLOCKERS.md`.

**WIOA ITA / ETPL / NJ “state training grants” tied to ETPL: not now.** Restricted ≠ payroll. HQ never auto-submits. **Never invented amounts or eligibility.** Forecast ≠ posted. If a theme has no verified open notice, it is labeled **none verified open**.

### Grant Center / HQ IDs already stored (docs only — production DB not queried)

| ID | HQ record | Open on 2026-12-02? |
|---|---|---|
| **EPA-OW-OWM-26-03** | `GRANT-FOUNDER-CONVERSION.md` — GO to **build not submit**; package close **2026-10-15**; not submitted | **No** — deadline past |
| **CC-13-2027** Monmouth mentoring | Funding dashboard **NO-GO**; deadline in that file **2026-10-27** | **No** |
| Stone / Borden / Grunin / MLK drafts | Unsent governance drafts | **Not** posted federal notices |

### Verified **open** (or still-open NJ) notices as of 2026-12-02 (evening re-fetch)

Eligibility and expenses **as stated** on the official page/PDF. **Application readiness** = can IFCDC apply **now as a nonprofit** vs **Unknown** / **not eligible as stated**.

| Opportunity | Official URL | Deadline **as stated** | Eligibility **as stated** | Allowable expenses **as stated** | Apply now as nonprofit? |
|---|---|---|---|---|---|
| **FY 2027 AmeriCorps VISTA** Request for Concept Papers | [americorps.gov/.../fy-2027-americorps-vista-request-concept-papers](https://www.americorps.gov/funding-opportunity/fy-2027-americorps-vista-request-concept-papers); guidance [PDF](https://www.americorps.gov/sites/default/files/document/2026-10/FY27_AmeriCorps_VISTA_Annual_Program_Guidance.pdf) | Concept papers **Cycle 1: January 7, 2027**; Cycle 2: March 4, 2027 | Public or private **nonprofit** or public agency (45 CFR § 2556.100); **not limited** to 501(c)(3). **Active SAM + UEI** required. Focus: anti-poverty capacity building (Economic Opportunity, Education, etc.) | VISTA is **volunteers / capacity building**; some partners receive grant funds (**Unknown** for IFCDC until NOFO budget instructions are applied). **Not HQ payroll.** | **Yes as class of applicant** (nonprofit). SAM Active: **Unknown**. Fit/capacity: **Unknown**. Do not contact regional office from this packet. |
| **FY 2027 AmeriCorps State and National Competitive Grants** (`AC-08-28-26`) | [simpler.grants.gov listing](https://simpler.grants.gov/opportunity/a608fb60-115f-4dbe-9b10-4b5efb6e8f5c); [NOFO PDF](https://www.americorps.gov/sites/default/files/document/2026-08/FY27_ASNCompetitiveNotice_Final.508.pdf) | **January 13, 2027**, 5:00 p.m. ET. **Single-state** applicants: state commission may set an **earlier** deadline (**Unknown** NJ commission date this session). | Includes **nonprofit organizations** (2 CFR 200.1). SAM Active + UEI. | AmeriCorps Volunteers (living allowance **not** a salary). Cost-reimbursement **match 24%** first three-year period (fixed-amount: no match **as stated**). Evidence-building costs allowable under 2 CFR § 200.455 **as stated**. **Restricted ≠ payroll.** | **Yes as class.** Single-state route / 20-member minimum exceptions: **Unknown** until Founder reads commission rules. Match source given $0 990-N: **Unknown**. |
| **NJDOL FY2027 SYWEP** | [NGO PDF](https://www.nj.gov/labor/assets/PDFs/Grants/FY27/11-5-26%20Revised%20FY27_02_SYWEP_NGO.pdf); [grants.shtml](https://www.nj.gov/labor/research-info/grants.shtml) | LOI **Dec 7, 2026** noon; **mandatory** TA **Dec 8**; application **Dec 21, 2026** noon via **IGX** | **Only** local WDBs, NJ municipalities, and **agencies that previously received SYWEP awards**. Others: partner/worksite **Interest Form** — **not** lead applicant | Personnel, admin **≤10%**, direct services, participant stipends **$3,400** × enrollment; max **$4,160** cost/participant **as stated** | **Not eligible as lead** unless IFCDC is a prior SYWEP awardee (**Unknown / not found** in HQ). Partner path is **not** a school grant. **Do not contact** YouthPrograms from this packet. |
| **NJDOL STEP-UP** (DVRS Pre-ETS NCO) | [grants.shtml FY2027 listing](https://www.nj.gov/labor/research-info/grants.shtml) | LOI was **Nov 23, 2026**; application **Dec 4, 2026** 3 p.m. to DVRSContracts (**do not email from this work**) | Private/public **nonprofits**, ILCs, FBOs, CRPs with capacity to serve students with disabilities | Pre-ETS / STEP-UP services **as stated** on listing (employment readiness for SWD) | **Class: nonprofit.** LOI date **already passed** as of this file. Whether a late application is accepted: **Unknown**. **Not** a PCS substitute. |
| **NJBUILD FY27 Women and Minority Veterans in Construction Trades** | [grants.shtml](https://www.nj.gov/labor/research-info/grants.shtml) | LOI **Dec 2, 2026** noon — **PAST** as of evening re-fetch; application **Dec 9, 2026** noon | Includes **public or private non-profit organizations (including CBOs)**; also ETPL entities. Open to orgs that **did not** receive FY2026 WMIC Round 2 and **new** applicants **as stated** | Construction-trades training, placement, supportive services **as stated** — **not** IT PCS | **Class: nonprofit.** LOI after noon: **Unknown** if still accepted. Occupational scope is **construction**, not School of Technology. Founder-only if pursued. |
| **NSF 26-503 CyberAI SFS** Innovation Track | [simpler.grants.gov](https://simpler.grants.gov/opportunity/c3b72a13-83cd-4e74-83d4-a8f130d8cc1b) | Innovation Track closing **April 5, 2027** | Innovation Track: **IHEs** and “Non-profit, **non-academic** organizations: independent museums, observatories, research laboratories, professional societies, and **similar organizations** … directly associated with educational or research activities.” Scholarship Track: **IHEs only**. PI must hold appointment at an eligible org **as stated**. | NSF education/workforce projects **as stated** on listing (documents “No documents are currently available” on simpler.grants.gov fetch) | **Unknown** whether a CDC is a “similar organization.” **Do not claim IHE eligibility.** Not school approval. |

### Themes with **none verified open** (this session)

| Theme | Result |
|---|---|
| Unrestricted **general operating** (GOS) federal/state NOFO | **None verified open** |
| **Equipment-only** NOFO for a nonprofit IT lab | **None verified open** |
| **ED adult education / AEFLA** competitive notice | **None verified open** (EOC instructions PDF showed **May 14, 2026** deadline — **past**) |
| **DOL ETA** open competitive workforce (non-earmark) | **ETA-TEGL-02-26** is **open** through **Jan 31, 2027** but eligibility is **only organizations named** in the appropriations appendix — IFCDC named: **Unknown / not verified**. Treat as **not a general nonprofit apply-now**. |
| **HHS/SAMHSA** capacity (non-clinical) | Open HHS hits reviewed (Title X, ORR residential, IES special-ed research) **do not match** IFCDC operating/workforce/youth/adult-ed/capacity as **stated** — not listed as pursue-now. SAMHSA items on third-party scrape were **forecast**. |
| **HUD Community Compass** | **Forecasted** (not posted) — **not** open |
| NJ DOL **Digital Literacy / GAINS R1 / IRFP** | Digital Literacy deadline **July 2, 2026** **past**. GAINS FY27 R1 application **Dec 4, 2026** — eligible class includes nonprofits **developing Registered Apprenticeship**; IFCDC RAP: **Unknown**. IRFP is **science/tech companies**, not CDCs. |

**Upskill incumbent-worker NGO** and similar employer grants are **not** IFCDC School of Technology and are **not** treated as open GOS.

---

## Founder decisions (still not taken)

Carry-forward D1–D12 in `FOUNDER-DECISIONS.md`. Phase 1 adds:

| # | Decision | This file |
|---|---|---|
| D1 | Legal name on PCS/IGX/SAM | After **free** BRC reprint |
| D8 | SAM Entity Administrator; no duplicate | Public search first; login **Founder-only** later |
| D9 | IGX AO registration | Founder-only; **not now from agents** |
| D5 | Which programs in a **first** site | Three **proposed** in §6 |
| D12 | Any grant GO | VISTA/ASN class-eligible; SYWEP lead **likely no**; match/SAM **Unknown** |
| D13 | Standing certificate **$25** | **Founder authorization** if PCS packet needs certified Good Standing **beyond** free BRC print |

---

## Missing documents (not fabricated)

- NJ BRC PDF; 10-digit entity ID; recency of Good Standing  
- Bylaws **file**  
- SAM **Active** status and **UEI value**  
- IGX AO approval  
- Instructional lease ≥1 year, CO, fire, floor plan  
- Liability + WC **certificates**  
- School bank account  
- Director/instructor Staff Data Forms + C&I proof  
- Lesson-level outlines, equipment lists, advisory letters, Section J, tuition  
- NJ charitable registration / Short Form Standing for solicitations (**Unknown / not found**)  
- NICRA  
- Prior SYWEP award (for SYWEP lead eligibility)

---

## Estimated expenses (official fees only + Unknown)

| Item | Amount | Notes |
|---|---|---|
| Online BRC reprint | **$0** as stated (DCA FAQ) | Founder inquiry |
| Name browse | **$0** as stated | |
| Short-form standing (nonprofit corporation) | **$25** official | **Do not pay** unless Founder authorizes |
| Status report | **$5** + **$1.25** convenience | Optional; Founder auth |
| Alternate name / name change filings | **$50+** on fee schedule | **Forbidden** this phase |
| PCS application fee | **$1,150** / site (12:41-2.2(f)) | **Not paid. Not authorized.** |
| Tuition bond **face** | **$20,000** | **Not premium. Not purchased.** Premium **Unknown**. |
| SAM.gov | **$0** | |
| IGX registration | **$0** stated for user signup; application **payment later** **Unknown** channel | |
| Lab/equipment/lease/insurance/C&I/instructors | **Unknown $** | Qualitative only in §5 |
| **Total cash this phase** | **$0** if Founder only uses free BRC/SAM public search | Any standing certificate is extra **Founder auth** |

---

## Packet paths

| Path | Role |
|---|---|
| `Documents/products/ifcdc-school/README.md` | Index |
| `Documents/products/ifcdc-school/PHASE-1-FOUNDER-WORKFLOW.md` | This Phase 1 workflow |
| `Documents/products/ifcdc-school/01-institutional-checklist.md` … `10-form-drafts-*.md` | Prior packet |
| `Documents/products/IFCDC-SCHOOL-OF-TECHNOLOGY-APPLICATION-READINESS.md` | Parent readiness memo |

**AT-30:** not touched.
