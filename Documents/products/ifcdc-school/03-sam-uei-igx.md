# SAM / UEI for IGX

**PROPOSED — NOT APPROVED.** This work **did not** log into SAM.gov or IGX, **did not** call `api.sam.gov`, and **did not** read production secrets. **Do not create a duplicate SAM entity.**

## What official sources say must appear

| Requirement | Official basis | IFCDC this session |
|---|---|---|
| IGX organization registration by an **Authorized Official** | [IGX instructions PDF](https://nj.gov/labor/labormarketinformation/assets/PDFs/coei/ETPL/IGXinstructions.pdf); [My Career NJ — Training Provider Resources](https://mycareer.nj.gov/training-provider-resources); login https://njdol.intelligrants.com/ | **Unknown — Founder**. Processing message: up to **3 days** (instructions) / **3 business days** (IGX Provider Training Manual 2024-07-19). |
| Active SAM registration when a federal matcher is used | GSA entity-validation materials (Inactive = not renewed within a year; **UEI remains** and does not expire) | SAM **Active** status: **Unknown**. |
| UEI format | GSA Unique Entity ID FAQ: Unique Entity ID (SAM) is a **12-character alphanumeric** ID. **EIN is not a UEI.** HQ EIN **47-3125994** must not be typed as UEI. DUNS retired. CAGE is separate. | Configured UEI **value**: **Unknown** (secrets not read). |
| Legal name + physical address uniqueness | GSA: entity uniqueness is legal name **and** physical address. DOE SAM Registration User Guide (Dec 2025): if SAM.gov says the entity **already exists**, **stop** and request a role; do not continue as a new entity. | Name conflict: see `02-legal-name.md`. Instructional vs mailing address: **Unknown**. |
| IGX payments after AO approval | My Career NJ: providers make **initial and renewal application payments in IGX** | Conflicts with 2020 packet **mailed** $1,150 check. **Which channel controls 2026: Unknown — Founder confirms in IGX.** |

The official **IGX registration PDF** fetched 2026-12-02 lists username/password/school registration only. It does **not** print the error string “SAM/UEI Number was not found.” That string was **not** found in HQ source. Diagnosis of an IGX screen error is therefore **not confirmed**.

## Likely causes of “SAM/UEI Number was not found” (official concepts, not a confirmed IGX bug)

| Likely cause | Why a matcher might fail | Founder check (Founder login only) |
|---|---|---|
| No **Active** SAM registration | Downstream systems often require Active, not merely a UEI on an Inactive / ID Assigned record | SAM.gov workspace: Active vs Inactive / Work in Progress / ID Assigned |
| UEI issued without completed registration | UEI can exist before full registration | Confirm registration purpose includes federal assistance if WIOA is a later goal |
| Wrong identifier | 9-digit EIN, CAGE, DUNS, spaces, or OCR errors | Paste **12-character** UEI only |
| Legal name / address mismatch | SAM uniqueness; IGX legal name should match SAM and Division of Revenue school name | Align after BRC; Center vs Corporation is unresolved |
| Public-search opt-out | Third parties cannot see opted-out entities | Entity Administrator view, not public search |
| Processing lag | FAC help documents “SAM.gov hasn’t finished processing a recent registration or update” as a class of “entity isn’t listed” errors ([FAC article](https://support.fac.gov/hc/en-us/articles/42499291954573-Why-does-the-system-say-my-entity-isn-t-listed-in-SAM-gov)) — **analogous**, not IGX-specific | Retry after SAM shows Active; do not open a second entity |
| HQ env empty | Integrations Hub treats missing `SAM_GOV_UEI` as “Not set” | **Not proof** SAM.gov lacks an entity |

## HQ env field presence only (no values)

Code expects `SAM_GOV_UEI` and/or `IFCDC_SAM_UEI`:

- `Apps/IMPERIAL-FOUNDATION-CDC/.env.example` — placeholders `YOUR-SAM-UEI-HERE`  
- `grantFeedConnectors.ts`, `integrationsHubEngine.ts`, `grantWriterEngine.ts` (`samUei`)

**Configured production value: Unknown.** Historical HQ SAM **entity API** 429 throttling is **irrelevant** to a Founder using the SAM.gov website. **This work did not auto-probe.**

## Duplicate-entity rule

If SAM.gov alerts that the entity already exists: **stop**. Obtain Entity Administrator / role on the **existing** IFCDC record. Uniqueness = separate legal entity and/or separate physical address. Do not “fix” a not-found error by registering again.
