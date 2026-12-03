/**
 * IFCDC black-and-gold PCS package PDF + DOCX. PROPOSED — NOT APPROVED on every page.
 * Not a filing. Not approval. No paid PDF SaaS.
 */
import {
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from "docx";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { EDUCATION_WATERMARK } from "./educationRegulatory";
import type { PcsExportSnapshot } from "./educationPcsExport";

const BLACK = rgb(10 / 255, 10 / 255, 10 / 255);
const GOLD = rgb(245 / 255, 200 / 255, 66 / 255);
const GOLD_DIM = rgb(212 / 255, 175 / 255, 55 / 255);
const CREAM = rgb(245 / 255, 240 / 255, 230 / 255);
const MUTED = rgb(80 / 255, 80 / 255, 80 / 255);
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;

function winAnsiSafe(text: string): string {
  return String(text ?? "")
    .replace(/\u2014|\u2013|\u2212/g, "-")
    .replace(/\u2265/g, ">=")
    .replace(/\u2264/g, "<=")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u2022/g, "*")
    .replace(/\u00a0/g, " ")
    .replace(/[^\t\n\r\x20-\x7e]/g, "?");
}

function wrapLines(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const paragraphs = winAnsiSafe(text).replace(/\r\n/g, "\n").split("\n");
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
) {
  page.drawRectangle({ x: 0, y: PAGE_H - 28, width: PAGE_W, height: 28, color: BLACK });
  page.drawRectangle({ x: 0, y: PAGE_H - 32, width: PAGE_W, height: 4, color: GOLD });
  page.drawText(winAnsiSafe("IFCDC  ·  School of Technology  ·  NJ PCS package"), {
    x: MARGIN,
    y: PAGE_H - 20,
    size: 9,
    font: bold,
    color: GOLD,
  });
  page.drawText(winAnsiSafe(EDUCATION_WATERMARK), {
    x: PAGE_W - MARGIN - bold.widthOfTextAtSize(winAnsiSafe(EDUCATION_WATERMARK), 9),
    y: PAGE_H - 20,
    size: 9,
    font: bold,
    color: GOLD,
  });
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 32, color: BLACK });
  page.drawRectangle({ x: 0, y: 32, width: PAGE_W, height: 3, color: GOLD_DIM });
  const foot = winAnsiSafe(`${versionLabel}  ·  not submitted  ·  not approved  ·  ${pageNum} / ${pageCount}`);
  page.drawText(foot, {
    x: MARGIN,
    y: 12,
    size: 8,
    font,
    color: GOLD,
  });
}

export async function renderPcsPackagePdf(snapshot: PcsExportSnapshot): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("IFCDC School of Technology — NJ PCS complete package");
  doc.setSubject(EDUCATION_WATERMARK);
  doc.setKeywords([EDUCATION_WATERMARK, "not submitted", "not approved", "Technology only"]);
  doc.setProducer("IFCDC HQ Education Center");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages: PDFPage[] = [];
  const versionLabel = `Version ${snapshot.versionNumber}`;

  const newPage = () => {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    return page;
  };

  let page = newPage();
  let y = PAGE_H - 80;

  const ensure = (need: number) => {
    if (y - need < 48) {
      page = newPage();
      y = PAGE_H - 56;
    }
  };

  const heading = (text: string, size = 14) => {
    ensure(size + 16);
    page.drawText(winAnsiSafe(text), { x: MARGIN, y, size, font: bold, color: BLACK });
    y -= size + 10;
  };

  const body = (text: string, size = 10, color = MUTED) => {
    const lines = wrapLines(text, font, size, PAGE_W - MARGIN * 2);
    for (const line of lines) {
      ensure(14);
      if (line) page.drawText(winAnsiSafe(line), { x: MARGIN, y, size, font, color });
      y -= 13;
    }
    y -= 4;
  };

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: BLACK });
  page.drawRectangle({ x: 0, y: PAGE_H - 18, width: PAGE_W, height: 18, color: GOLD });
  page.drawText("IMPERIAL FOUNDATION COMMUNITY DEVELOPMENT CENTER", {
    x: MARGIN,
    y: PAGE_H - 120,
    size: 11,
    font: bold,
    color: GOLD,
  });
  page.drawText("IFCDC School of Technology", {
    x: MARGIN,
    y: PAGE_H - 160,
    size: 26,
    font: bold,
    color: CREAM,
  });
  page.drawText(winAnsiSafe("NJ Private Career School — complete application package"), {
    x: MARGIN,
    y: PAGE_H - 190,
    size: 12,
    font,
    color: GOLD_DIM,
  });
  page.drawText("100% online instructional model (proposed)", {
    x: MARGIN,
    y: PAGE_H - 210,
    size: 11,
    font,
    color: CREAM,
  });
  page.drawText(winAnsiSafe(EDUCATION_WATERMARK), {
    x: MARGIN,
    y: PAGE_H - 280,
    size: 22,
    font: bold,
    color: GOLD,
  });
  page.drawText("Not submitted to NJDOL, NJDOE, or ETPL. Not a Certificate of Approval.", {
    x: MARGIN,
    y: PAGE_H - 310,
    size: 10,
    font,
    color: CREAM,
  });
  page.drawText("Not Board of Cosmetology approval. Barbering and Cosmetology remain ON HOLD.", {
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
    page.drawText(winAnsiSafe(line), { x: MARGIN, y: idY, size: 9, font, color: GOLD_DIM });
    idY -= 14;
  }
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 18, color: GOLD });

  page = newPage();
  y = PAGE_H - 56;
  heading("Table of contents");
  body("Package status: PROPOSED — NOT APPROVED. Sections below are Founder-saved HQ text, not agency exhibits.");
  for (const item of snapshot.tableOfContents) {
    body(`${item.number}. ${item.title}`);
  }

  heading("Supporting-document checklist");
  body("Checklist is internal readiness only. Unchecked items are outstanding. This is not a filing packet to TEU/IGX.");
  for (const row of snapshot.supportingDocuments) {
    body(`[${row.complete ? "x" : " "}] ${row.item} — ${row.status}`);
  }

  heading("Outstanding regulatory requirements");
  body(
    "Source: Documents/products/ifcdc-school/pcs-online/11-outstanding-requirements.md plus empty/Unknown fields in the saved plan. School approved: false.",
  );
  for (const row of snapshot.outstandingRequirements) {
    body(`[${row.complete ? "x" : " "}] ${row.group}: ${row.text}`);
  }

  heading("Plan field gaps (empty or Unknown)");
  if (!snapshot.planGaps.length) {
    body("No empty or Unknown flags detected in saved section bodies. This still does not mean the school is approved.");
  } else {
    for (const gap of snapshot.planGaps) {
      body(`${gap.number}. ${gap.label} — ${gap.reason}`);
    }
  }

  heading("Grant research input (not an award)");
  body(
    `${snapshot.grantResearchInput.mode}. Auto-apply forbidden: ${String(!snapshot.grantResearchInput.autoApply)}. Amounts in this package are not invented awards.`,
  );
  for (const cat of snapshot.grantResearchInput.categories) {
    body(`${cat.priority}. ${cat.label} — ${cat.note}`);
  }

  heading("AURA grant/education desk (read-only)");
  body(
    `Checklist readable by AURA: ${String(snapshot.auraReadiness.readable)}. Auto-submit: ${String(snapshot.auraReadiness.autoSubmit)}. AURA_EXECUTIVE_TASKS not enabled by this export.`,
  );
  body(`Incomplete items: ${snapshot.auraReadiness.incompleteCount}. Complete items: ${snapshot.auraReadiness.completeCount}.`);

  for (const section of snapshot.sections) {
    heading(`${section.number}. ${section.label}`, 13);
    body(section.body.trim() ? section.body : "(Empty in HQ database — not filled from markdown fixtures.)", 10, BLACK);
  }

  const pageCount = pages.length;
  pages.forEach((p, i) => {
    if (i === 0) {
      p.drawText(winAnsiSafe(EDUCATION_WATERMARK), {
        x: PAGE_W - MARGIN - bold.widthOfTextAtSize(winAnsiSafe(EDUCATION_WATERMARK), 9),
        y: PAGE_H - 12,
        size: 8,
        font: bold,
        color: BLACK,
      });
      return;
    }
    drawPageChrome(p, font, bold, i + 1, pageCount, versionLabel);
  });

  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

function goldRun(text: string, size = 20) {
  return new TextRun({ text, bold: true, color: "D4AF37", size, font: "Calibri" });
}

function bodyPara(text: string, opts?: { heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel]; gold?: boolean }) {
  return new Paragraph({
    heading: opts?.heading,
    spacing: { after: 160 },
    children: [
      new TextRun({
        text,
        font: "Calibri",
        size: opts?.heading ? 28 : 20,
        color: opts?.gold ? "D4AF37" : "0A0A0A",
        bold: Boolean(opts?.heading),
      }),
    ],
  });
}

export async function renderPcsPackageDocx(snapshot: PcsExportSnapshot): Promise<Buffer> {
  const versionLabel = `Version ${snapshot.versionNumber}`;
  const children: Paragraph[] = [
    bodyPara("Imperial Foundation Community Development Center", { gold: true }),
    bodyPara("IFCDC School of Technology", { heading: HeadingLevel.TITLE }),
    bodyPara("NJ Private Career School — complete application package (100% online proposed)"),
    bodyPara(EDUCATION_WATERMARK, { heading: HeadingLevel.HEADING_1, gold: true }),
    bodyPara("Not submitted to NJDOL, NJDOE, or ETPL. Not a Certificate of Approval. Not Board of Cosmetology approval."),
    bodyPara(
      `EIN ${snapshot.identity.ein} · NJ entity ${snapshot.identity.njEntityId} · formed ${snapshot.identity.formed}. No second corporation. BRC ${snapshot.identity.brc}. SAM ${snapshot.identity.sam}.`,
    ),
    bodyPara(`${versionLabel} · exported ${snapshot.exportedAt}`),
    bodyPara("Table of contents", { heading: HeadingLevel.HEADING_1 }),
    ...snapshot.tableOfContents.map((item) => bodyPara(`${item.number}. ${item.title}`)),
    bodyPara("Supporting-document checklist", { heading: HeadingLevel.HEADING_1 }),
    ...snapshot.supportingDocuments.map((row) => bodyPara(`[${row.complete ? "x" : " "}] ${row.item} — ${row.status}`)),
    bodyPara("Outstanding regulatory requirements", { heading: HeadingLevel.HEADING_1 }),
    ...snapshot.outstandingRequirements.map((row) => bodyPara(`[${row.complete ? "x" : " "}] ${row.group}: ${row.text}`)),
    bodyPara("Plan field gaps (empty or Unknown)", { heading: HeadingLevel.HEADING_1 }),
    ...(snapshot.planGaps.length
      ? snapshot.planGaps.map((gap) => bodyPara(`${gap.number}. ${gap.label} — ${gap.reason}`))
      : [bodyPara("No empty or Unknown flags detected in saved section bodies. This still does not mean approval.")]),
    bodyPara("Grant research input (not an award)", { heading: HeadingLevel.HEADING_1 }),
    bodyPara(`${snapshot.grantResearchInput.mode}. Auto-apply forbidden.`),
    ...snapshot.grantResearchInput.categories.map((cat) => bodyPara(`${cat.priority}. ${cat.label} — ${cat.note}`)),
    bodyPara("AURA grant/education desk (read-only)", { heading: HeadingLevel.HEADING_1 }),
    bodyPara(
      `Readable: ${String(snapshot.auraReadiness.readable)}. Auto-submit: ${String(snapshot.auraReadiness.autoSubmit)}. Incomplete: ${snapshot.auraReadiness.incompleteCount}.`,
    ),
  ];

  for (const section of snapshot.sections) {
    children.push(bodyPara(`${section.number}. ${section.label}`, { heading: HeadingLevel.HEADING_1 }));
    children.push(
      bodyPara(section.body.trim() ? section.body : "(Empty in HQ database — not filled from markdown fixtures.)"),
    );
  }

  const doc = new Document({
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
                  goldRun("IFCDC  ·  School of Technology  ·  NJ PCS package  ·  ", 18),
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
