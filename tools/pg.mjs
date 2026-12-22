// ฐานข้อมูลจำลองในเครื่อง (PGlite) สำหรับทดสอบ schema.sql โดยไม่ต้องมี Supabase
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, existsSync } from 'node:fs';

export const TEACHER = '00000000-0000-4000-8000-000000000001';

export async function openDb(extraSql = '') {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema extensions; create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema public, extensions, auth to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    insert into auth.users values ('${TEACHER}');
  `);
  await db.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  for (const file of (process.env.MODULES ?? 'video,live').split(',').filter(Boolean).map(m => m + '.sql')) {
    const url = new URL('../db/' + file, import.meta.url);
    if (existsSync(url)) await db.exec(readFileSync(url, 'utf8'));
  }
  await db.exec(`insert into public.teachers values ('${TEACHER}')`);
  if (extraSql) await db.exec(extraSql);
  return db;
}

// เรียกฟังก์ชันในบทบาท anon (user = null) หรือ authenticated เหมือนผ่าน Supabase
export function rpc(db, fn, args = {}, user = null) {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('bad function name');
  const names = Object.keys(args);
  if (names.some(n => !/^[a-z_]+$/.test(n))) throw new Error('bad argument name');
  return db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user || '']);
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
    const values = names.map(n => {
      const v = args[n];
      return v !== null && typeof v === 'object' && !(n === 'p_sids') ? JSON.stringify(v) : v;
    });
    const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
    const res = await tx.query(sql, values);
    return res.rows[0].r;
  });
}
