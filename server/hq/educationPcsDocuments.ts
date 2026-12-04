/**
 * IFCDC black-and-gold PCS package PDF + DOCX. PROPOSED — NOT APPROVED on every page.
 * Not a filing. Not approval. No paid PDF SaaS.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AlignmentType,
  BorderStyle,
  Document,
  FileChild,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  TableOfContents,
  TextRun,
} from "docx";
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { EDUCATION_WATERMARK } from "./educationRegulatory";
import { pdfSafeText, splitRichTextBlocks } from "./educationPcsText";
import type { EducationSchoolSlug } from "./educationRegulatory";
import type { SchoolPackagePathway } from "./educationSchoolPackage";
import { packageBranding, RESTRICTED_GRANT_PAYROLL_SENTENCE } from "./educationSchoolPackage";

export type SchoolPackageRenderSnapshot = {
  watermark: string;
  submitted?: false;
  approved?: false;
  schoolKey: EducationSchoolSlug | string;
  pathway?: SchoolPackagePathway;
  versionNumber: number;
  exportedAt: string;
  identity: {
    legalName: string;
    ein: string;
    njEntityId: string;
    formed: string;
    brc: string;
    sam: string;
  };
  branding?: ReturnType<typeof packageBranding>;
  tableOfContents: Array<{ number: string; title: string; destId: string }>;
  tocPageByDestId?: Record<string, number>;
  hoursValidation?: {
    founderProposedHours: number | null;
    founderTheoryHours: number | null;
    founderPracticalHours: number | null;
    officialHours: number;
    officialTheoryHours: number;
    officialPracticalHours: number;
    parsedSubjectCount: number;
    structuredMatch: boolean;
    match: boolean;
  };
  sections: Array<{ id: string; number: number; label: string; body: string }>;
  supportingDocuments: Array<{
    item: string;
    status: string;
    statusLabel: string;
    complete: boolean;
  }>;
  outstandingRequirements: Array<{ group: string; text: string; complete: boolean }>;
  planGaps: Array<{ id: string; number: number; label: string; reason: string }>;
  grantResearchInput: {
    mode: string;
    autoApply: false;
    inventedAwardsForbidden: true;
    categories: Array<{ id: string; label: string; priority: number; note: string }>;
    grantCenterListingsAsStored: Array<{ id: string; title: string; awarded: boolean; received: boolean }>;
    proposedPlanningBudget: {
      awarded: false;
      received: false;
      notGrantCenterAwardedDollars: true;
      proposedPlanningTotal: number | null;
      amounts: number[];
      categories: Array<{
        label: string;
        amount: number | null;
        amountUnknown?: boolean;
        awarded: false;
        received: false;
        proposedPlanning: true;
      }>;
    };
  };
  auraReadiness: {
    readable: true;
    autoSubmit: false;
    auraExecutiveTasksEnabled: false;
    completeCount: number;
    incompleteCount: number;
    items: Array<{ group: string; text: string; complete: boolean }>;
  };
  hoursNote?: string;
  barbersAppNote?: string;
};

function brandingOf(snapshot: SchoolPackageRenderSnapshot) {
  return snapshot.branding ?? packageBranding((snapshot.schoolKey as EducationSchoolSlug) || "technology");
}

const BLACK = rgb(10 / 255, 10 / 255, 10 / 255);
const GOLD = rgb(245 / 255, 200 / 255, 66 / 255);
const GOLD_DIM = rgb(212 / 255, 175 / 255, 55 / 255);
const CREAM = rgb(245 / 255, 240 / 255, 230 / 255);
const MUTED = rgb(80 / 255, 80 / 255, 80 / 255);
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;
const LINE = 13;

type DestMap = Record<string, { pageIndex: number; y: number }>;

function fontsDir(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "fonts");
}

function wrapLines(text: string, font: PDFFont, size: number, maxWidth: number, unicodeFont: boolean): string[] {
  const paragraphs = pdfSafeText(text, { unicodeFont }).replace(/\r\n/g, "\n").split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const trial = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(trial, size) <= maxWidth) {
        current = trial;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length ? lines : [""];
}

function drawPageChrome(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  pageNum: number,
  pageCount: number,
  versionLabel: string,
  unicodeFont: boolean,
  headerLine: string,
) {
  const safe = (value: string) => pdfSafeText(value, { unicodeFont });
  page.drawRectangle({ x: 0, y: PAGE_H - 28, width: PAGE_W, height: 28, color: BLACK });
  page.drawRectangle({ x: 0, y: PAGE_H - 32, width: PAGE_W, height: 4, color: GOLD });
  page.drawText(safe(headerLine), {
    x: MARGIN,
    y: PAGE_H - 20,
    size: 9,
    font: bold,
    color: GOLD,
  });
  const mark = safe(EDUCATION_WATERMARK);
  page.drawText(mark, {
    x: PAGE_W - MARGIN - bold.widthOfTextAtSize(mark, 9),
    y: PAGE_H - 20,
    size: 9,
    font: bold,
    color: GOLD,
  });
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 32, color: BLACK });
  page.drawRectangle({ x: 0, y: 32, width: PAGE_W, height: 3, color: GOLD_DIM });
  const foot = safe(`${versionLabel}  ·  not submitted  ·  not approved  ·  ${pageNum} / ${pageCount}`);
  page.drawText(foot, {
    x: MARGIN,
    y: 12,
    size: 8,
    font,
    color: GOLD,
  });
}

function addLink(page: PDFPage, destPage: PDFPage, destY: number, x: number, y: number, w: number, h: number) {
  const context = page.doc.context;
  const dest = context.obj([destPage.ref, PDFName.of("XYZ"), null, PDFNumber.of(destY), null]);
  const annot = context.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [x, y, x + w, y + h],
    Border: [0, 0, 0],
    Dest: dest,
  });
  page.node.addAnnot(context.register(annot));
}

async function embedUnicodeFonts(doc: PDFDocument): Promise<{
  font: PDFFont;
  bold: PDFFont;
  unicodeFont: boolean;
}> {
  const regularPath = path.join(fontsDir(), "NotoSans-Regular.ttf");
  const boldPath = path.join(fontsDir(), "NotoSans-Bold.ttf");
  if (existsSync(regularPath) && existsSync(boldPath)) {
    try {
      const fontkitMod = await import("@pdf-lib/fontkit");
      const fontkit = (fontkitMod as { default?: unknown }).default ?? fontkitMod;
      doc.registerFontkit(fontkit as Parameters<PDFDocument["registerFontkit"]>[0]);
      const font = await doc.embedFont(readFileSync(regularPath));
      const bold = await doc.embedFont(readFileSync(boldPath));
      return { font, bold, unicodeFont: true };
    } catch {
      /* Helvetica fallback with encoding-safe substitution */
    }
  }
  return {
    font: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    unicodeFont: false,
  };
}

type FlowBlock =
  | { kind: "heading"; text: string; destId: string; size: number }
  | { kind: "body"; text: string }
  | { kind: "toc"; text: string; destId: string };

type LaidCmd = { pageIndex: number; y: number; block: FlowBlock; line: string };

function tocEntryLine(item: { number: string; title: string }, pageNo: number | string): string {
  const label = `${item.number}. ${item.title}`;
  const page = String(pageNo);
  const dots = ".".repeat(Math.max(4, 70 - label.length - page.length));
  return `${label} ${dots} ${page}`;
}

function assembleDocumentFlow(snapshot: SchoolPackageRenderSnapshot, pageByDest: Record<string, number>): FlowBlock[] {
  return [
    { kind: "heading", text: "Table of contents", destId: "toc", size: 14 },
    {
      kind: "body",
      text: "Package status: PROPOSED - NOT APPROVED. Sections below are Founder-saved HQ text, not agency exhibits. Page numbers match this PDF.",
    },
    ...snapshot.tableOfContents.map((item) => ({
      kind: "toc" as const,
      destId: item.destId,
      text: tocEntryLine(item, pageByDest[item.destId] ?? 0),
    })),
    ...snapshotFlow(snapshot),
  ];
}

function snapshotFlow(snapshot: SchoolPackageRenderSnapshot): FlowBlock[] {
  const blocks: FlowBlock[] = [
    { kind: "heading", text: "Supporting-document checklist", destId: "supporting", size: 14 },
    {
      kind: "body",
      text: "Checklist is internal readiness only. Status is missing / uploaded-unverified / founder-attested / independently-verified. Unverified items are outstanding. This is not a filing packet to TEU/IGX.",
    },
    ...snapshot.supportingDocuments.map((row) => ({
      kind: "body" as const,
      text: `* ${row.item} [${row.status}] ${row.statusLabel}`,
    })),
    { kind: "heading", text: "Outstanding regulatory requirements", destId: "outstanding", size: 14 },
    {
      kind: "body",
      text:
        snapshot.pathway === "board_cosmetology"
          ? "Source: N.J.A.C. 13:28-6.2 Board school-license application items plus empty/Unknown/UNVERIFIED fields in the saved plan. School approved: false. Founder-saved text is not Board approval."
          : "Source: Documents/products/ifcdc-school/pcs-online/11-outstanding-requirements.md plus empty/Unknown/UNVERIFIED fields in the saved plan. School approved: false. Founder-saved text is not a complete regulatory filing.",
    },
    ...snapshot.outstandingRequirements.map((row) => ({
      kind: "body" as const,
      text: `* [${row.complete ? "x" : " "}] ${row.group}: ${row.text}`,
    })),
    ...(snapshot.hoursNote
      ? ([
          { kind: "heading" as const, text: "Clock-hour validation (PROPOSED)", destId: "hours", size: 14 },
          { kind: "body" as const, text: snapshot.hoursNote },
        ] as FlowBlock[])
      : []),
    { kind: "heading", text: "Plan field gaps (empty or Unknown)", destId: "gaps", size: 14 },
    ...(snapshot.planGaps.length
      ? snapshot.planGaps.map((gap) => ({
          kind: "body" as const,
          text: `* ${gap.number}. ${gap.label} - ${gap.reason}`,
        }))
      : [
          {
            kind: "body" as const,
            text: "No empty or Unknown flags detected in saved section bodies. This still does not mean the school is approved.",
          },
        ]),
    { kind: "heading", text: "Grant research input (not an award)", destId: "grants", size: 14 },
    {
      kind: "body",
      text: `${snapshot.grantResearchInput.mode}. Auto-apply forbidden. Proposed planning totals are research inputs, not Grant Center awarded/received dollars. ${RESTRICTED_GRANT_PAYROLL_SENTENCE}`,
    },
    ...snapshot.grantResearchInput.categories.map((cat) => ({
      kind: "body" as const,
      text: `* ${cat.priority}. ${cat.label} - ${cat.note}`,
    })),
    ...snapshot.grantResearchInput.proposedPlanningBudget.categories.map((cat) => ({
      kind: "body" as const,
      text: `* Proposed: ${cat.label} - ${cat.amountUnknown || cat.amount == null ? "Unknown" : `$${cat.amount.toLocaleString("en-US")}`} (not awarded, not received)`,
    })),
    { kind: "heading", text: "AURA grant/education desk (read-only)", destId: "aura", size: 14 },
    {
      kind: "body",
      text: `Checklist readable by AURA: ${String(snapshot.auraReadiness.readable)}. Auto-submit: ${String(snapshot.auraReadiness.autoSubmit)}. Incomplete items: ${snapshot.auraReadiness.incompleteCount}. Complete items: ${snapshot.auraReadiness.completeCount}.`,
    },
    ...(snapshot.barbersAppNote
      ? ([
          { kind: "heading" as const, text: "Barbers App supplemental educational resource", destId: "barbers-app", size: 14 },
          { kind: "body" as const, text: snapshot.barbersAppNote },
        ] as FlowBlock[])
      : []),
    ...snapshot.sections.flatMap((section) => [
      { kind: "heading" as const, text: `${section.number}. ${section.label}`, destId: `section-${section.id}`, size: 13 },
      {
        kind: "body" as const,
        text: section.body.trim() ? section.body : "(Empty in HQ database - not filled from markdown fixtures.)",
      },
    ]),
  ];
  return blocks;
}

function paginateFlow(
  blocks: FlowBlock[],
  font: PDFFont,
  bold: PDFFont,
  unicodeFont: boolean,
  startPageIndex: number,
): { pageCount: number; dests: DestMap; cmds: LaidCmd[] } {
  const dests: DestMap = {};
  const cmds: LaidCmd[] = [];
  let pageIndex = startPageIndex;
  let y = PAGE_H - 56;
  const ensure = (need: number) => {
    if (y - need < 48) {
      pageIndex += 1;
      y = PAGE_H - 56;
    }
  };
  for (const block of blocks) {
    if (block.kind === "heading") {
      ensure(block.size + 16);
      dests[block.destId] = { pageIndex, y };
      cmds.push({ pageIndex, y, block, line: block.text });
      y -= block.size + 10;
      continue;
    }
    const lines = wrapLines(block.text, font, 10, PAGE_W - MARGIN * 2, unicodeFont);
    for (const line of lines) {
      ensure(14);
      cmds.push({ pageIndex, y, block, line });
      y -= LINE;
    }
    y -= 4;
  }
  return { pageCount: pageIndex + 1, dests, cmds };
}

export function layoutSchoolPackage(
  snapshot: SchoolPackageRenderSnapshot,
  font: PDFFont,
  bold: PDFFont,
  unicodeFont: boolean,
) {
  let pageByDest: Record<string, number> = { cover: 1 };
  let laid = paginateFlow(assembleDocumentFlow(snapshot, pageByDest), font, bold, unicodeFont, 1);
  for (let i = 0; i < 3; i++) {
    laid = paginateFlow(assembleDocumentFlow(snapshot, pageByDest), font, bold, unicodeFont, 1);
    pageByDest = { cover: 1 };
    for (const [id, dest] of Object.entries({ toc: laid.dests.toc, ...laid.dests })) {
      if (dest) pageByDest[id] = dest.pageIndex + 1;
    }
  }
  const dests: DestMap = {
    cover: { pageIndex: 0, y: PAGE_H - 80 },
    ...laid.dests,
  };
  pageByDest.cover = 1;
  return { dests, pageByDest, cmds: laid.cmds, pageCount: laid.pageCount };
}

export async function renderPcsPackagePdf(snapshot: SchoolPackageRenderSnapshot): Promise<Buffer> {
  const branding = brandingOf(snapshot);
  const doc = await PDFDocument.create();
  doc.setTitle(branding.pdfTitle);
  doc.setSubject(EDUCATION_WATERMARK);
  doc.setKeywords(branding.keywords);
  doc.setProducer("IFCDC HQ Education Center");
  const { font, bold, unicodeFont } = await embedUnicodeFonts(doc);
  const safe = (value: string) => pdfSafeText(value, { unicodeFont });
  const pages: PDFPage[] = [];
  const versionLabel = `Version ${snapshot.versionNumber}`;

  const newPage = () => {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    return page;
  };

  let page = newPage();
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: BLACK });
  page.drawRectangle({ x: 0, y: PAGE_H - 18, width: PAGE_W, height: 18, color: GOLD });
  page.drawText("IMPERIAL FOUNDATION COMMUNITY DEVELOPMENT CENTER", {
    x: MARGIN,
    y: PAGE_H - 120,
    size: 11,
    font: bold,
    color: GOLD,
  });
  page.drawText(branding.schoolName, {
    x: MARGIN,
    y: PAGE_H - 160,
    size: 26,
    font: bold,
    color: CREAM,
  });
  page.drawText(safe(branding.coverSubtitle), {
    x: MARGIN,
    y: PAGE_H - 190,
    size: 12,
    font,
    color: GOLD_DIM,
  });
  if (snapshot.schoolKey === "technology") {
    page.drawText("100% online instructional model (proposed)", {
      x: MARGIN,
      y: PAGE_H - 210,
      size: 11,
      font,
      color: CREAM,
    });
  }
  page.drawText(safe(EDUCATION_WATERMARK), {
    x: MARGIN,
    y: PAGE_H - 280,
    size: 22,
    font: bold,
    color: GOLD,
  });
  page.drawText(safe(branding.coverDisclaimers[0] ?? ""), {
    x: MARGIN,
    y: PAGE_H - 310,
    size: 10,
    font,
    color: CREAM,
  });
  page.drawText(safe(branding.coverDisclaimers[1] ?? ""), {
    x: MARGIN,
    y: PAGE_H - 326,
    size: 10,
    font,
    color: CREAM,
  });
  const idLines = [
    `Legal name: ${snapshot.identity.legalName}`,
    `EIN ${snapshot.identity.ein}  ·  NJ entity ${snapshot.identity.njEntityId}  ·  formed ${snapshot.identity.formed}`,
    `No second corporation. No second EIN. BRC ${snapshot.identity.brc}. SAM ${snapshot.identity.sam}.`,
    `${versionLabel}  ·  exported ${snapshot.exportedAt}`,
    "Founder HQ internal package. Do not treat as a license, ETPL listing, or tuition schedule.",
  ];
  let idY = 160;
  for (const line of idLines) {
    page.drawText(safe(line), { x: MARGIN, y: idY, size: 9, font, color: GOLD_DIM });
    idY -= 14;
  }
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 18, color: GOLD });

  const layout = layoutSchoolPackage(snapshot, font, bold, unicodeFont);
  snapshot.tocPageByDestId = layout.pageByDest;
  const needed = Math.max(layout.pageCount, 2);
  while (pages.length < needed) newPage();
  const tocLinkRects: Array<{ page: PDFPage; x: number; y: number; w: number; h: number; destId: string }> = [];
  for (const cmd of layout.cmds) {
    const target = pages[cmd.pageIndex];
    if (!target) continue;
    if (cmd.block.kind === "heading") {
      target.drawText(safe(cmd.line), { x: MARGIN, y: cmd.y, size: cmd.block.size, font: bold, color: BLACK });
      continue;
    }
    const color = cmd.line.startsWith("(Empty") ? MUTED : cmd.block.kind === "toc" ? MUTED : BLACK;
    if (cmd.line) target.drawText(safe(cmd.line), { x: MARGIN, y: cmd.y, size: 10, font, color });
    if (cmd.block.kind === "toc") {
      tocLinkRects.push({ page: target, x: MARGIN, y: cmd.y - 2, w: PAGE_W - MARGIN * 2, h: 14, destId: cmd.block.destId });
    }
  }

  for (const link of tocLinkRects) {
    const dest = layout.dests[link.destId];
    const destPage = pages[dest?.pageIndex ?? 0];
    if (!destPage) continue;
    addLink(link.page, destPage, dest?.y ?? PAGE_H - 56, link.x, link.y, link.w, link.h);
  }

  const pageCount = pages.length;
  pages.forEach((p, i) => {
    if (i === 0) {
      const mark = safe(EDUCATION_WATERMARK);
      p.drawText(mark, {
        x: PAGE_W - MARGIN - bold.widthOfTextAtSize(mark, 9),
        y: PAGE_H - 12,
        size: 8,
        font: bold,
        color: BLACK,
      });
      return;
    }
    drawPageChrome(p, font, bold, i + 1, pageCount, versionLabel, unicodeFont, branding.headerLine);
  });

  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

function goldRun(text: string, size = 20) {
  return new TextRun({ text: pdfSafeText(text, { unicodeFont: true }), bold: true, color: "D4AF37", size, font: "Calibri" });
}

function bodyPara(text: string, opts?: { heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel]; gold?: boolean }) {
  return new Paragraph({
    heading: opts?.heading,
    spacing: { after: 200, line: 276 },
    children: [
      new TextRun({
        text: pdfSafeText(text, { unicodeFont: true }),
        font: "Calibri",
        size: opts?.heading ? 28 : 22,
        color: opts?.gold ? "D4AF37" : "0A0A0A",
        bold: Boolean(opts?.heading),
      }),
    ],
  });
}

function listItem(text: string, numbered = false, numberingRef = "pcs-numbers") {
  return new Paragraph({
    style: "ListParagraph",
    numbering: { reference: numbered ? numberingRef : "pcs-bullets", level: 0 },
    spacing: { after: 80, line: 276 },
    children: [
      new TextRun({
        text: pdfSafeText(text, { unicodeFont: true }),
        font: "Calibri",
        size: 22,
        color: "0A0A0A",
      }),
    ],
  });
}

function paragraphsFromText(text: string, numberingRef = "pcs-numbers"): Paragraph[] {
  return splitRichTextBlocks(text).map((block) => {
    if (block.type === "ul") return listItem(block.text, false);
    if (block.type === "ol") return listItem(block.text, true, numberingRef);
    return bodyPara(block.text);
  });
}

export async function renderPcsPackageDocx(snapshot: SchoolPackageRenderSnapshot): Promise<Buffer> {
  if (!snapshot.tocPageByDestId) {
    const probe = await PDFDocument.create();
    const fonts = await embedUnicodeFonts(probe);
    snapshot.tocPageByDestId = layoutSchoolPackage(snapshot, fonts.font, fonts.bold, fonts.unicodeFont).pageByDest;
  }
  const branding = brandingOf(snapshot);
  const versionLabel = `Version ${snapshot.versionNumber}`;
  const children: FileChild[] = [
    bodyPara("Imperial Foundation Community Development Center", { gold: true }),
    bodyPara(branding.schoolName, { heading: HeadingLevel.TITLE }),
    bodyPara(branding.coverSubtitle),
    bodyPara(EDUCATION_WATERMARK, { heading: HeadingLevel.HEADING_1, gold: true }),
    bodyPara(branding.coverDisclaimers.join(" ")),
    bodyPara(
      `EIN ${snapshot.identity.ein} · NJ entity ${snapshot.identity.njEntityId} · formed ${snapshot.identity.formed}. No second corporation. BRC ${snapshot.identity.brc}. SAM ${snapshot.identity.sam}.`,
    ),
    bodyPara(`${versionLabel} · exported ${snapshot.exportedAt}`),
    bodyPara("Table of contents", { heading: HeadingLevel.HEADING_1 }),
    new Paragraph({
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: "Page numbers below follow this generated package. Word can also refresh the TOC field.",
          font: "Calibri",
          size: 20,
          italics: true,
        }),
      ],
    }),
    new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-1" }),
    ...snapshot.tableOfContents.map((item) => {
      const pageNo = snapshot.tocPageByDestId?.[item.destId] ?? snapshot.tocPageByDestId?.cover ?? "";
      return bodyPara(`${item.number}. ${item.title} .......... ${pageNo}`);
    }),
    bodyPara("Supporting-document checklist", { heading: HeadingLevel.HEADING_1 }),
    bodyPara("Status is missing / uploaded-unverified / founder-attested / independently-verified. Founder-saved text is not independently verified."),
    ...snapshot.supportingDocuments.map((row) => listItem(`${row.item} [${row.status}] ${row.statusLabel}`)),
    bodyPara("Outstanding regulatory requirements", { heading: HeadingLevel.HEADING_1 }),
    ...snapshot.outstandingRequirements.map((row) => listItem(`[ ] ${row.group}: ${row.text}`)),
    ...(snapshot.hoursNote
      ? [bodyPara("Clock-hour validation (PROPOSED)", { heading: HeadingLevel.HEADING_1 }), bodyPara(snapshot.hoursNote)]
      : []),
    bodyPara("Plan field gaps (empty or Unknown)", { heading: HeadingLevel.HEADING_1 }),
    ...(snapshot.planGaps.length
      ? snapshot.planGaps.map((gap) => listItem(`${gap.number}. ${gap.label} - ${gap.reason}`))
      : [bodyPara("No empty or Unknown flags detected in saved section bodies. This still does not mean approval.")]),
    bodyPara("Grant research input (not an award)", { heading: HeadingLevel.HEADING_1 }),
    bodyPara(
      `${snapshot.grantResearchInput.mode}. Auto-apply forbidden. Proposed planning is not awarded Grant Center money. ${RESTRICTED_GRANT_PAYROLL_SENTENCE}`,
    ),
    ...snapshot.grantResearchInput.categories.map((cat) => listItem(`${cat.priority}. ${cat.label} - ${cat.note}`)),
    ...snapshot.grantResearchInput.proposedPlanningBudget.categories.map((cat) =>
      listItem(
        `Proposed: ${cat.label} - ${cat.amountUnknown || cat.amount == null ? "Unknown" : `$${cat.amount.toLocaleString("en-US")}`} (not awarded, not received)`,
      ),
    ),
    bodyPara("AURA grant/education desk (read-only)", { heading: HeadingLevel.HEADING_1 }),
    bodyPara(
      `Readable: ${String(snapshot.auraReadiness.readable)}. Auto-submit: ${String(snapshot.auraReadiness.autoSubmit)}. Incomplete: ${snapshot.auraReadiness.incompleteCount}.`,
    ),
    ...(snapshot.barbersAppNote
      ? [
          bodyPara("Barbers App supplemental educational resource", { heading: HeadingLevel.HEADING_1 }),
          bodyPara(snapshot.barbersAppNote),
        ]
      : []),
  ];

  for (const section of snapshot.sections) {
    children.push(bodyPara(`${section.number}. ${section.label}`, { heading: HeadingLevel.HEADING_1 }));
    children.push(
      ...paragraphsFromText(
        section.body.trim() ? section.body : "(Empty in HQ database - not filled from markdown fixtures.)",
        `pcs-numbers-section-${section.id}`,
      ),
    );
  }

  const decimalLevel = {
    level: 0,
    format: LevelFormat.DECIMAL,
    text: "%1.",
    alignment: AlignmentType.LEFT,
    start: 1,
    style: { paragraph: { indent: { left: 720, hanging: 360 } } },
  };
  const doc = new Document({
    numbering: {
      config: [
        {
          reference: "pcs-bullets",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "\u2022",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
        {
          reference: "pcs-numbers",
          levels: [decimalLevel],
        },
        ...snapshot.sections.map((section) => ({
          reference: `pcs-numbers-section-${section.id}`,
          levels: [{ ...decimalLevel }],
        })),
      ],
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 720, bottom: 720, left: 720, right: 720 } },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: "D4AF37", space: 8 } },
                children: [
                  goldRun(`${branding.headerLine}  ·  `, 18),
                  goldRun(EDUCATION_WATERMARK, 18),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                border: { top: { style: BorderStyle.SINGLE, size: 12, color: "D4AF37", space: 8 } },
                children: [
                  goldRun(`${versionLabel}  ·  not submitted  ·  not approved  ·  page `, 16),
                  new TextRun({ children: [PageNumber.CURRENT], color: "D4AF37", bold: true, size: 16, font: "Calibri" }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  const buf = await Packer.toBuffer(doc);
  return Buffer.from(buf);
}
