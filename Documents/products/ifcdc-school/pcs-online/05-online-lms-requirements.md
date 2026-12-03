# (5) Online LMS requirements (proposed)

**PROPOSED.** HQ has an **internal LMS-lite** under the Education Center. It is **not** a public student LMS. Flag `IFCDC_EDUCATION_CENTER_ENABLED` default **false**. **No public enrollment.**

## Regulatory hooks

- 12:41-2.2(b)13: catalog must include calendar/schedules, attendance, grading, records.  
- 12:41-2.2(b)15–16: transcript elements and record-retention plan.  
- 6A:19-7.3 / curriculum checklist: methods of delivery, educational technology, evaluation instruments.  
- 6A:19-7.4: DOE/NJDOL verification that instructional equipment identified in the application **is available** — for online, that is the **LMS + student computing environment** (**how they verify: UNVERIFIED**).

## Proposed functional requirements (not a vendor purchase)

| Requirement | Purpose | Now |
|---|---|---|
| Authenticated unique student accounts | Identity for attendance/exams | Internal HQ only; no public students |
| Course shells matching approved titles | Section J / catalog identity | Draft titles only |
| Clock-hour or session logging | Attendance 12:41-2.2(b)13iv | Internal attendance API exists; **not live school use** |
| Quiz/exam records | 12:41-2.2(b)15 grades | Internal exams API |
| Assignment/capstone dropbox | Evaluation evidence | **Unknown product** |
| Gradebook → transcript fields | Sample transcript | Template only |
| Retention / export | Record retention plan | HQ isolated backup design; **not production** |
| Accessibility | Civil rights / ADA assurances on Statement of Assurances | **Unknown audit** |
| Uptime / support hours | Distance continuity | **Unknown** |
| Proctoring | **Unknown — Founder** | Not selected |

**Do not buy a commercial LMS from this packet.** No extra spend authorized.

## Student equipment (proposed)

Broadband; computer; webcam/mic for scheduled sessions; browser. **Exact specs Unknown.**

## Data location

Student PII would be NJ school records. **Physical** “file cabinets containing student records” remain on the 12:41-2.2(b)12 floor-plan list even if primary storage is electronic — **how TEU applies this to 100% online: UNVERIFIED.**
