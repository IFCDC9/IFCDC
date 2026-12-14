import sqlite3 from "sqlite3";
import { open, Database } from "sqlite";
import { getDataDir, getDbPath } from "./config/dataPaths";

let db: Database | null = null;
let opening: Promise<Database> | null = null;

/** Shared HQ sqlite file (ifcdc.db) pragmas. WAL lets Resolve reads proceed during HQ schema writes. */
export async function configureHqSqliteConnection(connection: Database): Promise<void> {
  await connection.exec("PRAGMA busy_timeout = 5000");
  await connection.exec("PRAGMA journal_mode = WAL");
  await connection.exec("PRAGMA synchronous = NORMAL");
}

export async function getDb(): Promise<Database> {
  if (db) return db;

  if (!opening) opening = (async () => {
    getDataDir();
    const connection = await open({ filename: getDbPath(), driver: sqlite3.Database });
    try {
      await configureHqSqliteConnection(connection);
      db = connection;
      return connection;
    } catch (error) {
      await connection.close();
      throw error;
    }
  })().catch(error => { opening = null; throw error; });
  return opening;
}

export async function closeDbForTests(): Promise<void> {
  const connection = db;
  db = null;
  opening = null;
  if (connection) await connection.close();
}

export { db };
