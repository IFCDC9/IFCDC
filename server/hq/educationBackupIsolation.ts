import crypto from "crypto";
import fs from "fs";
import path from "path";
import sqlite3 from "sqlite3";
import { open, type Database } from "sqlite";
import { getDbPath, getDataDir } from "../config/dataPaths";
import { getDb } from "../db";
import { ensureEducationTables } from "./educationSchema";

export const EDUCATION_BACKUP_TABLES = [
  "hq_edu_schools",
  "hq_edu_campuses",
  "hq_edu_programs",
  "hq_edu_program_approvals",
  "hq_edu_activation_flags",
  "hq_edu_students",
  "hq_edu_applications",
  "hq_edu_enrollments",
  "hq_edu_sis_notes",
  "hq_edu_lms_courses",
  "hq_edu_lms_progress",
  "hq_edu_curriculum_units",
  "hq_edu_schedules",
  "hq_edu_attendance",
  "hq_edu_exams",
  "hq_edu_faculty",
  "hq_edu_transcripts",
  "hq_edu_compliance_items",
  "hq_edu_accreditation",
  "hq_edu_tuition_ledger",
  "hq_edu_scholarships",
  "hq_edu_budget_lines",
  "hq_edu_inventory",
  "hq_edu_placements",
  "hq_edu_audit",
  "hq_edu_admin_plans",
  "hq_edu_pcs_exports",
  "hq_edu_school_package_exports",
] as const;

const OPTIONAL_BACKUP_TABLES = new Set(["hq_edu_pcs_exports", "hq_edu_school_package_exports"]);

const BACKUP_NAME = /^edu-\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/;
const IDENT = /^[a-z][a-z0-9_]*$/i;

export function educationBackupDir(): string {
  const dir = path.join(getDataDir(), "education-isolated-backups");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function educationRecoveryDir(): string {
  const dir = path.join(getDataDir(), "education-isolated-recovery");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function assertInside(dir: string, candidate: string): string {
  const root = fs.realpathSync(dir);
  const resolved = fs.existsSync(candidate) ? fs.realpathSync(candidate) : path.resolve(candidate);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Path is outside the approved education backup directory.");
  }
  return resolved;
}

export function resolveApprovedBackupFile(nameOrPath: string): string {
  const base = path.basename(String(nameOrPath ?? ""));
  if (!BACKUP_NAME.test(base)) {
    throw new Error("Invalid education backup filename.");
  }
  const full = path.resolve(educationBackupDir(), base);
  return assertInside(educationBackupDir(), full);
}

function safeIdent(name: string): string {
  if (!IDENT.test(name) || !(EDUCATION_BACKUP_TABLES as readonly string[]).includes(name)) {
    throw new Error("Unrestricted SQL identifier rejected.");
  }
  return name;
}

function sha256(payload: string): string {
  return crypto.createHash("sha256").update(payload).digest("hex");
}

async function columnNames(db: Database, table: string): Promise<Set<string>> {
  const info = (await db.all(`PRAGMA table_info(${safeIdent(table)})`)) as Array<{ name: string }>;
  return new Set(info.map((c) => c.name).filter((n) => IDENT.test(n)));
}

export async function exportEducationIsolatedBackup(): Promise<{
  file: string;
  tables: number;
  rows: number;
  sha256: string;
}> {
  await ensureEducationTables();
  const db = await getDb();
  const dump: Record<string, unknown[]> = {};
  let rows = 0;
  for (const table of EDUCATION_BACKUP_TABLES) {
    const data = (await db.all(`SELECT * FROM ${safeIdent(table)}`)) as unknown[];
    dump[table] = data;
    rows += data.length;
  }
  const dumpJson = JSON.stringify(dump);
  const digest = sha256(dumpJson);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(educationBackupDir(), `edu-${stamp}.json`);
  assertInside(educationBackupDir(), file);
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        watermark: "PROPOSED — NOT APPROVED",
        sha256: digest,
        expectedTables: [...EDUCATION_BACKUP_TABLES],
        dump,
      },
      null,
      2,
    ),
  );
  return { file, tables: EDUCATION_BACKUP_TABLES.length, rows, sha256: digest };
}

export type RestoredExact = {
  students: Array<{ id: string; student_code: string; program_id: string | null }>;
  enrollments: Array<{ id: string; student_id: string; program_id: string }>;
  audit: Array<{ id: string; action: string; detail: string }>;
  attendance: Array<{ id: string; student_id: string; program_id: string; session_date: string; clock_hours: number }>;
  idsByTable: Record<string, string[]>;
};

export async function restoreEducationIsolatedBackup(filePath: string): Promise<{
  restored: number;
  recoveryDb: string;
  sha256: string;
  productionDbUntouched: true;
  exact: RestoredExact;
}> {
  const src = resolveApprovedBackupFile(filePath);
  if (!fs.existsSync(src)) throw new Error("Isolated education backup not found");
  const parsed = JSON.parse(fs.readFileSync(src, "utf8")) as {
    dump?: Record<string, Array<Record<string, unknown>>>;
    sha256?: string;
  };
  if (!parsed.dump || typeof parsed.dump !== "object") {
    throw new Error("Backup schema invalid: missing dump.");
  }
  const dumpKeys = Object.keys(parsed.dump);
  for (const key of dumpKeys) {
    if (!(EDUCATION_BACKUP_TABLES as readonly string[]).includes(key)) {
      throw new Error(`Backup schema invalid: unexpected table ${key}.`);
    }
  }
  for (const table of EDUCATION_BACKUP_TABLES) {
    if (!Object.prototype.hasOwnProperty.call(parsed.dump, table)) {
      if (OPTIONAL_BACKUP_TABLES.has(table)) {
        parsed.dump[table] = [];
        continue;
      }
      throw new Error(`Backup schema invalid: missing table ${table}.`);
    }
    if (!Array.isArray(parsed.dump[table])) {
      throw new Error(`Backup schema invalid: ${table} must be an array.`);
    }
  }
  if (typeof parsed.sha256 !== "string" || !parsed.sha256.trim()) {
    throw new Error("Backup checksum missing.");
  }
  const dumpJson = JSON.stringify(parsed.dump);
  const digest = sha256(dumpJson);
  if (parsed.sha256 !== digest) {
    throw new Error("Backup checksum mismatch.");
  }

  const recoveryName = `recovery-${path.basename(src, ".json")}.sqlite`;
  const recoveryDb = path.resolve(educationRecoveryDir(), recoveryName);
  assertInside(educationRecoveryDir(), recoveryDb);
  if (path.resolve(recoveryDb) === path.resolve(getDbPath())) {
    throw new Error("Restore refused: recovery path matches production DB.");
  }
  if (fs.existsSync(recoveryDb)) fs.unlinkSync(recoveryDb);

  const rec = await open({ filename: recoveryDb, driver: sqlite3.Database });
  let restored = 0;
  try {
    await ensureEducationTables(rec);
    for (const table of EDUCATION_BACKUP_TABLES) {
      const allowed = await columnNames(rec, table);
      const records = parsed.dump[table] ?? [];
      for (const recRow of records) {
        const cols = Object.keys(recRow).filter((c) => allowed.has(c) && IDENT.test(c));
        if (!cols.length) continue;
        const placeholders = cols.map(() => "?").join(",");
        await rec.run(
          `INSERT INTO ${safeIdent(table)} (${cols.join(",")}) VALUES (${placeholders})`,
          ...cols.map((c) => recRow[c]),
        );
        restored += 1;
      }
    }
    const students = (await rec.all(
      "SELECT id, student_code, program_id FROM hq_edu_students ORDER BY id",
    )) as RestoredExact["students"];
    const enrollments = (await rec.all(
      "SELECT id, student_id, program_id FROM hq_edu_enrollments ORDER BY id",
    )) as RestoredExact["enrollments"];
    const audit = (await rec.all(
      "SELECT id, action, detail FROM hq_edu_audit ORDER BY id",
    )) as RestoredExact["audit"];
    const attendance = (await rec.all(
      "SELECT id, student_id, program_id, session_date, clock_hours FROM hq_edu_attendance ORDER BY id",
    )) as RestoredExact["attendance"];
    const idsByTable: Record<string, string[]> = {};
    for (const table of EDUCATION_BACKUP_TABLES) {
      const info = (await rec.all(`PRAGMA table_info(${safeIdent(table)})`)) as Array<{ name: string; pk: number }>;
      const pk = info
        .filter((c) => c.pk > 0 && IDENT.test(c.name))
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);
      const key = pk[0] ?? (info.some((c) => c.name === "id") ? "id" : "");
      if (!key || !IDENT.test(key)) {
        idsByTable[table] = [];
        continue;
      }
      const rows = (await rec.all(`SELECT ${key} as id FROM ${safeIdent(table)} ORDER BY ${key}`)) as Array<{
        id: string;
      }>;
      idsByTable[table] = rows.map((r) => String(r.id));
    }
    return {
      restored,
      recoveryDb,
      sha256: digest,
      productionDbUntouched: true,
      exact: { students, enrollments, audit, attendance, idsByTable },
    };
  } finally {
    await rec.close();
  }
}
