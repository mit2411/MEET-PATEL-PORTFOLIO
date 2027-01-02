import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _portfolioSchemaPromise: Promise<void> | undefined;
}

function getConnectionString(): string {
  return (
    process.env['DATABASE_URL'] ||
    process.env['POSTGRES_URL'] ||
    process.env['POSTGRES_PRISMA_URL'] ||
    process.env['SUPABASE_DB_URL'] ||
    ''
  ).trim();
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env['SQL_HOST'] || getConnectionString());
}

export const createPool = () => {
  if (!global._postgresPool) {
    const connStr = getConnectionString();
    const useSsl =
      process.env['SQL_SSL'] === 'true' ||
      /sslmode=require|supabase|neon\.tech|render\.com/i.test(connStr) ||
      Boolean(process.env['VERCEL'] && connStr);

    global._postgresPool = connStr
      ? new Pool({
          connectionString: connStr,
          max: process.env['VERCEL'] ? 3 : 10,
          idleTimeoutMillis: 10000,
          connectionTimeoutMillis: 15000,
          ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        })
      : new Pool({
          host: process.env['SQL_HOST'],
          user: process.env['SQL_USER'],
          password: process.env['SQL_PASSWORD'],
          database: process.env['SQL_DB_NAME'],
          max: process.env['VERCEL'] ? 3 : 10,
          idleTimeoutMillis: 10000,
          connectionTimeoutMillis: 15000,
          ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

export async function ensurePortfolioSchema(): Promise<void> {
  if (!isDatabaseConfigured()) {
    throw new Error(
      'Database connection is not configured. Add SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME or DATABASE_URL in environment variables.',
    );
  }
  if (!global._portfolioSchemaPromise) {
    global._portfolioSchemaPromise = (async () => {
      // If all tables already exist (e.g. Cloud SQL provisioned via Drizzle push), skip DDL
      // so app roles without CREATE DATABASE privilege never trigger permission errors.
      const existing = await pool.query<{
        users_tbl: string | null;
        bookings_tbl: string | null;
        messages_tbl: string | null;
        portal_tbl: string | null;
        settings_tbl: string | null;
        payments_tbl: string | null;
        has_schema: boolean;
      }>(`
        SELECT
          to_regclass('meet_portfolio.mp_portfolio_users')::text AS users_tbl,
          to_regclass('meet_portfolio.mp_portfolio_bookings')::text AS bookings_tbl,
          to_regclass('meet_portfolio.mp_portfolio_messages')::text AS messages_tbl,
          to_regclass('meet_portfolio.mp_portfolio_portal_access')::text AS portal_tbl,
          to_regclass('meet_portfolio.mp_portfolio_settings')::text AS settings_tbl,
          to_regclass('meet_portfolio.mp_portfolio_payments')::text AS payments_tbl,
          EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = 'meet_portfolio') AS has_schema
      `);

      const row = existing.rows[0];
      if (
        row &&
        row.users_tbl &&
        row.bookings_tbl &&
        row.messages_tbl &&
        row.portal_tbl &&
        row.settings_tbl &&
        row.payments_tbl
      ) {
        // Ensure newer optional columns exist on upgraded databases without touching other schemas
        try {
          const colCheck = await pool.query<{ exists: boolean }>(`
            SELECT EXISTS(
              SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'meet_portfolio'
                AND table_name = 'mp_portfolio_payments'
                AND column_name = 'website_url'
            ) AS exists
          `);
          if (!colCheck.rows[0]?.exists) {
            await pool.query(
              `ALTER TABLE meet_portfolio.mp_portfolio_payments ADD COLUMN IF NOT EXISTS website_url TEXT NOT NULL DEFAULT '';`,
            );
          }
        } catch (colErr) {
          console.error('Optional website_url column migration skipped:', colErr);
        }
        return;
      }

      if (!row?.has_schema) {
        await pool.query(`CREATE SCHEMA IF NOT EXISTS meet_portfolio;`);
      }

      const ddlStatements = [
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_users (
          id SERIAL PRIMARY KEY,
          uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          photo_url TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'user',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_bookings (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES meet_portfolio.mp_portfolio_users(id),
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          meeting_type TEXT NOT NULL,
          appointment_date TEXT NOT NULL,
          appointment_time TEXT NOT NULL,
          agenda TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          admin_note TEXT NOT NULL DEFAULT '',
          confirmation_email_sent BOOLEAN NOT NULL DEFAULT FALSE,
          confirmed_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_messages (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES meet_portfolio.mp_portfolio_users(id),
          sender_name TEXT NOT NULL,
          sender_email TEXT NOT NULL,
          subject TEXT NOT NULL,
          body TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'unread',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_portal_access (
          id SERIAL PRIMARY KEY,
          portal_key TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_settings (
          id SERIAL PRIMARY KEY,
          setting_key TEXT NOT NULL UNIQUE,
          setting_value TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS meet_portfolio.mp_portfolio_payments (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES meet_portfolio.mp_portfolio_users(id),
          invoice_number TEXT NOT NULL UNIQUE,
          client_name TEXT NOT NULL,
          client_email TEXT NOT NULL,
          client_phone TEXT NOT NULL DEFAULT '',
          project_title TEXT NOT NULL,
          website_url TEXT NOT NULL DEFAULT '',
          package_name TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          amount INTEGER NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'UPI',
          transaction_ref TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending',
          confirm_token TEXT NOT NULL UNIQUE,
          receipt_token TEXT NOT NULL,
          admin_note TEXT NOT NULL DEFAULT '',
          confirmed_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
      ];

      for (const ddl of ddlStatements) {
        await pool.query(ddl);
      }
    })().catch((err) => {
      global._portfolioSchemaPromise = undefined;
      throw err;
    });
  }
  return global._portfolioSchemaPromise;
}
