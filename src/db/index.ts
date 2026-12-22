import "dotenv/config";
import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import * as schema from "./schema/index.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.warn("DATABASE_URL não configurada - banco indisponível");
}

type DB = ReturnType<typeof drizzle<typeof schema>>;

export const sql = url ? neon(url) : (null as unknown as ReturnType<typeof neon>);
export const db: DB = (url ? drizzle({ client: sql, schema }) : (null as unknown)) as DB;
export const dbConfigured = Boolean(url);

// Neon HTTP returns rows by default when fullResults is not requested.
export async function queryRows(query: PromiseLike<unknown>): Promise<Record<string, any>[]> {
  return await query as Record<string, any>[];
}
