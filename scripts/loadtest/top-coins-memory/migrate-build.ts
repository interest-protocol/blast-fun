import pg from "pg";
import { migrateDatabase } from "@blast/core/modules/database/migrations.ts";
const pool = new pg.Pool({ connectionString: process.env.DB, max: 1 });
await migrateDatabase(pool); await pool.end(); console.log("web ok");
