/**
 * Public HTML parser for https://cfnj.org/find-grants/ — no login, no portal scrape.
 * Amounts, access codes, and dates are copied only when printed on the page.
 */
export const CFNJ_FIND_GRANTS_URL = "https://cfnj.org/find-grants/";
export const CFNJ_PORTAL_URL = "https://www.grantinterface.com/Home/Logon?urlkey=cfnjgrants";
export const CFNJ_FUNDER_NAME = "Community Foundation of New Jersey";

export type CfnjListingBucket = "current" | "upcoming" | "unknown";

export type CfnjPublicOpportunity = {
  slug: string;
  title: string;
  funder: string;
  bucket: CfnjListingBucket;
  listingStatus: "open" | "upcoming" | "closed" | "unknown";
  summary: string;
  eligibilityAsPublished: string;
  accessCodeAsPublished: string;
  fundingLimitAsPublished: string;
  deadlineAsPublished: string;
  openingDateAsPublished: string;
  openingDateIso: string | null;
  deadlineIso: string | null;
  amountMin: number | null;
  amountMax: number | null;
  taxClassAsPublished: string;
  sourceUrl: string;
  portalUrl: string;
  rankingLabels: string[];
};

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function squeeze(text: string): string {
  return text.replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function stripTags(html: string): string {
  return squeeze(
    decodeEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|h\d)>/gi, "\n")
        .replace(/<li[^>]*>/gi, "\n- ")
        .replace(/<[^>]+>/g, " "),
    ),
  );
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

export function parsePublishedIsoDate(raw: string): string | null {
  const text = raw.replace(/\./g, "");
  const m = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const day = String(m[2]).padStart(2, "0");
  return `${m[3]}-${month}-${day}`;
}

function firstListValue(block: string, label: RegExp): string {
  const match = block.match(label);
  if (!match) return "Unknown";
  const value = decodeEntities(match[1] || "").replace(/^[-:\s]+/, "").trim();
  return value || "Unknown";
}

function extractPublishedAmounts(amountLine: string): { min: number | null; max: number | null } {
  if (!amountLine || amountLine === "Unknown") return { min: null, max: null };
  const nums = [...amountLine.matchAll(/\$[\s]*([0-9][0-9,]*(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, "")));
  const finite = nums.filter((n) => Number.isFinite(n));
  if (!finite.length) return { min: null, max: null };
  return { min: Math.min(...finite), max: Math.max(...finite) };
}

export function rankingLabelsFromPublishedText(title: string, body: string): string[] {
  const blob = `${title}\n${body}`.toLowerCase();
  const labels: string[] = [];
  if (/\b(general operating|unrestricted|gos|capacity|overhead|admin)\b/.test(blob)) labels.push("GOS");
  if (/\b(hr|human resources|staffing|workforce|personnel)\b/.test(blob)) labels.push("HR");
  if (/\b(payroll|salary|salaries|wages)\b/.test(blob)) labels.push("payroll");
  if (/\b(community program|community grant|existing program|mentorship|children|youth|nonprofit)\b/.test(blob)) {
    labels.push("existing_community_programs");
  }
  return labels;
}

function taxClassAsPublished(pageText: string, block: string): string {
  const blob = `${pageText}\n${block}`;
  const m = blob.match(/501\s*\(\s*c\s*\)\s*\(\s*3\s*\)/i);
  if (m) return m[0].replace(/\s+/g, "");
  return "Unknown";
}

function listingStatus(bucket: CfnjListingBucket, block: string): CfnjPublicOpportunity["listingStatus"] {
  if (/currently closed|this opportunity is currently closed/i.test(block)) return "closed";
  if (bucket === "current") return "open";
  if (bucket === "upcoming") return "upcoming";
  return "unknown";
}

function parseHeadingBlocks(html: string, tag: "h2" | "h3"): { title: string; innerStart: number; headingEnd: number }[] {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const out: { title: string; innerStart: number; headingEnd: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    out.push({ title: stripTags(m[1]), innerStart: m.index, headingEnd: m.index + m[0].length });
  }
  return out;
}

export function parseCfnjFindGrantsHtml(html: string, sourceUrl = CFNJ_FIND_GRANTS_URL): CfnjPublicOpportunity[] {
  if (!html.trim()) return [];
  const h2 = parseHeadingBlocks(html, "h2");
  const h3 = parseHeadingBlocks(html, "h3");
  if (!h3.length) return [];

  const pageText = stripTags(html);
  const opportunities: CfnjPublicOpportunity[] = [];

  for (let i = 0; i < h3.length; i++) {
    const heading = h3[i];
    const next = h3[i + 1]?.innerStart ?? html.length;
    const blockHtml = html.slice(heading.headingEnd, next);
    const block = stripTags(blockHtml);
    const title = heading.title.replace(/\*$/, "").trim();
    if (!title || /community foundation of new jersey/i.test(title) && title.length < 40) continue;
    if (/^find grants$/i.test(title)) continue;

    const section = [...h2].reverse().find((s) => s.innerStart < heading.innerStart);
    const sectionTitle = (section?.title || "").toLowerCase();
    let bucket: CfnjListingBucket = "unknown";
    if (sectionTitle.includes("current")) bucket = "current";
    else if (sectionTitle.includes("upcoming")) bucket = "upcoming";

    const access = firstListValue(block, /access code:\s*([^\n]+)/i).replace(/\s+-\s+deadline.*$/i, "").trim();
    const amountLine = firstListValue(block, /grant amount:\s*([^\n]+)/i);
    const deadlineLine = firstListValue(block, /deadline and notification:\s*([^\n]+)/i);
    const available = title.match(/\(available\s+([^)]+)\)/i)?.[1]
      || block.match(/available\s+([A-Za-z]+\.?\s+\d{1,2},\s+\d{4})/i)?.[0]
      || "Unknown";
    const amounts = extractPublishedAmounts(amountLine);
    const openingIso = parsePublishedIsoDate(String(available));
    const deadlineIso = deadlineLine !== "Unknown" && !/rolling/i.test(deadlineLine)
      ? parsePublishedIsoDate(deadlineLine)
      : null;
    const status = listingStatus(bucket, `${title}\n${block}`);
    const summary = block.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4).join(" ").slice(0, 800) || "Unknown";

    opportunities.push({
      slug: slugify(title.replace(/\(available[^)]+\)/i, "")),
      title: title.replace(/\s+\(available[^)]+\)/i, "").trim(),
      funder: CFNJ_FUNDER_NAME,
      bucket,
      listingStatus: status,
      summary,
      eligibilityAsPublished: block.match(/open to[^\n.]+|eligibility[^\n]+/i)?.[0] || "Unknown",
      accessCodeAsPublished: access,
      fundingLimitAsPublished: amountLine,
      deadlineAsPublished: deadlineLine,
      openingDateAsPublished: available === "Unknown" ? "Unknown" : String(available),
      openingDateIso: openingIso,
      deadlineIso,
      amountMin: amounts.min,
      amountMax: amounts.max,
      taxClassAsPublished: taxClassAsPublished(pageText, block),
      sourceUrl,
      portalUrl: CFNJ_PORTAL_URL,
      rankingLabels: rankingLabelsFromPublishedText(title, block),
    });
  }

  return opportunities.filter((o) => o.title.length > 3);
}

export function publicDiscoverySucceeded(opts: {
  httpStatus: number;
  contentType: string;
  parsedCount: number;
}): boolean {
  const html = /html/i.test(opts.contentType) || opts.contentType === "";
  return opts.httpStatus === 200 && html && opts.parsedCount > 0;
}

export function isQualifiedActionable(opp: CfnjPublicOpportunity): boolean {
  const hasDeadline = Boolean(opp.deadlineIso) || (opp.deadlineAsPublished !== "Unknown" && !/rolling/i.test(opp.deadlineAsPublished));
  const c3 = /501\(c\)\(3\)/i.test(opp.taxClassAsPublished);
  return opp.listingStatus === "open" && hasDeadline && c3;
}
