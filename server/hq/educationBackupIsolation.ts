import fs from "fs";
import path from "path";
import { getDb } from "../db";
import { getDataDir } from "../config/dataPaths";
import { ensureEducationTables } from "./educationSchema";

const TABLES = [
  "hq_edu_schools",
  "hq_edu_campuses",
  "hq_edu_programs",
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
];

export function educationBackupDir(): string {
  const dir = path.join(getDataDir(), "education-isolated-backups");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function exportEducationIsolatedBackup(): Promise<{ file: string; tables: number; rows: number }> {
  await ensureEducationTables();
  const db = await getDb();
  const dump: Record<string, unknown[]> = {};
  let rows = 0;
  for (const table of TABLES) {
    const data = (await db.all(`SELECT * FROM ${table}`)) as unknown[];
    dump[table] = data;
    rows += data.length;
  }
  const file = path.join(educationBackupDir(), `edu-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify({ watermark: "PROPOSED — NOT APPROVED", dump }, null, 2));
  return { file, tables: TABLES.length, rows };
}

export async function restoreEducationIsolatedBackup(filePath: string): Promise<{ restored: number }> {
  if (!fs.existsSync(filePath)) throw new Error("Isolated education backup not found");
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { dump: Record<string, Array<Record<string, unknown>>> };
  await ensureEducationTables();
  const db = await getDb();
  let restored = 0;
  await db.exec("BEGIN");
  try {
    for (const table of TABLES) {
      await db.exec(`DELETE FROM ${table}`);
      const records = parsed.dump[table] ?? [];
      for (const rec of records) {
        const cols = Object.keys(rec);
        const placeholders = cols.map(() => "?").join(",");
        await db.run(
          `INSERT INTO ${table} (${cols.join(",")}) VALUES (${placeholders})`,
          ...cols.map((c) => rec[c]),
        );
        restored += 1;
      }
    }
    await db.exec("COMMIT");
  } catch (err) {
    await db.exec("ROLLBACK");
    throw err;
  }
  return { restored };
}
