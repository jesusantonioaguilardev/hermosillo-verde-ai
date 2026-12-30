// Postgres en memoria con las migraciones de migrations/ y lo mínimo de Amplify que usan: auth."user" y los roles.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const CARPETA = new URL('../migrations/', import.meta.url);
const MIGRACIONES = fs.readdirSync(CARPETA).filter(f => f.endsWith('.sql')).sort()
    .map(f => fs.readFileSync(new URL(f, CARPETA), 'utf8'));
// En Amplify el id de una cuenta es texto y auth.uid() lo saca del token de la sesión.
const AMPLIFY = `
create role anon; create role authenticated;
create schema auth;
create table auth."user" (id text primary key, name text, email text, "emailVerified" boolean default true, "createdAt" timestamptz default now());
create function auth.uid() returns text language sql stable as $$ select nullif(current_setting('t.uid', true), '') $$;
grant usage on schema auth to anon, authenticated;`;

export const ID = Object.fromEntries(['ana', 'coord', 'extrano', 'beto'].map(n => [n, `cuenta-${n}-0123456789abcdef`]));

export async function nuevaBase() {
    const db = new PGlite();
    await db.exec(AMPLIFY);
    for (const migracion of MIGRACIONES) await db.exec(migracion);
    for (const [nombre, id] of Object.entries(ID)) await db.query('insert into auth."user" (id, email) values ($1, $2)', [id, `${nombre}@x.mx`]);
    for (const [nombre, rol] of [['ana', 'comite'], ['beto', 'comite'], ['coord', 'coordinador']]) {
        await db.query('select privado.alta_miembro($1, $2, $3)', [`${nombre}@x.mx`, nombre, rol]);
    }

    // quien: null para visitante, o una clave de ID. Devuelve { filas, cambios } o { error }.
    async function como(quien, sql) {
        await db.exec('reset role');
        await db.query("select set_config('t.uid', $1, false)", [quien ? ID[quien] : '']);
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
