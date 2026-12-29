// Postgres en memoria con schema.sql y lo mínimo de Supabase que usa: auth, storage y los roles.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const ESQUEMA = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const SUPABASE = `
create role anon; create role authenticated;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('t.jwt', true), '')::jsonb $$;
grant usage on schema auth, storage to anon, authenticated;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated;
create function storage.foldername(n text) returns text[] language sql as $$ select (string_to_array(n, '/'))[1:array_length(string_to_array(n, '/'), 1) - 1] $$;`;

export const ID = Object.fromEntries(['ana', 'coord', 'extrano', 'beto'].map((n, i) => [n, `00000000-0000-0000-0000-00000000000${i + 1}`]));

export async function nuevaBase() {
    const db = new PGlite();
    await db.exec(SUPABASE);
    await db.exec(ESQUEMA);
    await db.exec(ESQUEMA); // Debe poder ejecutarse otra vez.
    for (const [nombre, id] of Object.entries(ID)) await db.query('insert into auth.users values ($1, $2)', [id, `${nombre}@x.mx`]);
    for (const [nombre, rol] of [['ana', 'comite'], ['beto', 'comite'], ['coord', 'coordinador']]) {
        await db.query('select privado.alta_miembro($1, $2, $3)', [`${nombre}@x.mx`, nombre, rol]);
    }

    // quien: null para visitante, o una clave de ID. Devuelve { filas, cambios } o { error }.
    async function como(quien, sql, { jwt = '' } = {}) {
        await db.exec('reset role');
        await db.query("select set_config('t.uid', $1, false), set_config('t.jwt', $2, false)", [quien ? ID[quien] : '', jwt && JSON.stringify(jwt)]);
        await db.exec(`set role ${quien ? 'authenticated' : 'anon'}`);
        try {
            const r = await db.query(sql);
            return { filas: r.rows, cambios: r.affectedRows };
        } catch (e) {
            return { error: e.message };
        } finally {
            await db.exec('reset role');
        }
    }
    return { db, como };
}

export function altaSitio(cambios = {}) {
    const sitio = { nombre: 'Parque', lat: 29.08, lng: -110.96, fecha: '2026-11-28', comite: 'Comité A', mezquite: 10, torote: 5, ...cambios };
    const valores = Object.values(sitio).map(v => typeof v === 'string' ? `'${v}'` : v);
    return `insert into sitios (${Object.keys(sitio)}) values (${valores}) returning id, arboles`;
}
