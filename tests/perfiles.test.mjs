import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const niega = async (quien, sql, motivo, opciones) => assert.match((await como(quien, sql, opciones)).error ?? 'SE PERMITIÓ', motivo);
const permite = async (quien, sql, opciones) => { const r = await como(quien, sql, opciones); assert.equal(r.error, undefined); return r; };
const PERMISO = /permission denied|row-level security/;
const foto = (quien, nombre) => `insert into storage.objects (bucket_id, name) values ('perfiles', '${ID[quien]}/${nombre}.jpg')`;

test('solo el comité ve los perfiles, sin correos', async () => {
    await niega(null, 'select * from miembros', PERMISO);
    assert.equal((await permite('extrano', 'select * from miembros')).filas.length, 0);
    const { filas } = await permite('ana', 'select * from miembros');
    assert.equal(filas.length, 3);
    assert.ok(!JSON.stringify(filas).includes('@'));
});

test('cada quien edita su perfil, menos el rol', async () => {
    assert.equal((await permite('ana', "update miembros set nombre = 'Ana', comite = 'Norte'")).cambios, 1);
    await niega('ana', "update miembros set rol = 'coordinador'", PERMISO);
    await niega('ana', `update miembros set usuario_id = '${ID.extrano}'`, PERMISO);
    await niega('ana', `update miembros set foto_path = '${ID.beto}/a.jpg'`, /miembros_foto_check/);
    await niega('ana', "select privado.alta_miembro('extrano@x.mx', 'x', 'coordinador')", PERMISO);
});

test('las fotos de perfil son privadas y propias', async () => {
    await permite('ana', foto('ana', 'a'));
    await niega('ana', foto('beto', 'b'), PERMISO);
    await niega('extrano', foto('extrano', 'c'), PERMISO);
    await niega(null, foto('ana', 'd'), PERMISO);
    await permite('ana', foto('ana', 'e'));
    await permite('ana', foto('ana', 'f'));
    await niega('ana', foto('ana', 'g'), PERMISO);
    for (const quien of [null, 'extrano']) assert.equal((await permite(quien, 'select id from storage.objects')).filas.length, 0);
    assert.equal((await permite('beto', 'select id from storage.objects')).filas.length, 3);
    assert.equal((await permite('beto', 'delete from storage.objects')).cambios, 0);
});

test('mis_datos trae solo lo propio', async () => {
    await permite('ana', altaSitio());
    const datos = async quien => (await permite(quien, 'select mis_datos() as d')).filas[0].d;
    assert.equal((await datos('ana')).sitios_registrados.length, 1);
    assert.equal((await datos('ana')).correo, 'ana@x.mx');
    assert.equal((await datos('beto')).sitios_registrados.length, 0);
});

test('los roles los maneja coordinación y siempre queda alguien', async () => {
    for (const f of ['mis_datos()', 'borrar_mi_cuenta()', `cambiar_rol('${ID.ana}', 'coordinador')`, `quitar_miembro('${ID.ana}')`]) {
        await niega(null, `select ${f}`, PERMISO);
    }
    await niega('ana', `select cambiar_rol('${ID.ana}', 'coordinador')`, /Solo un coordinador/);
    await niega('ana', `select quitar_miembro('${ID.beto}')`, /Solo un coordinador/);
    await niega('coord', `select cambiar_rol('${ID.coord}', 'comite')`, /al menos un coordinador/);
    await niega('coord', `select quitar_miembro('${ID.coord}')`, /al menos un coordinador/);
    await niega('coord', `select cambiar_rol('${ID.beto}', 'rey')`, /miembros_rol_check/);
    await permite('coord', `select cambiar_rol('${ID.beto}', 'coordinador')`);
});

test('borrar la cuenta exige un inicio de sesión reciente', async () => {
    const jwt = (method, hace) => ({ jwt: { amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - hace }] } });
    const borrar = 'select borrar_mi_cuenta()';
    for (const opciones of [undefined, jwt('password', 3600), jwt('oauth', 3600), jwt('otp', 5)]) await niega('ana', borrar, /iniciar sesión/, opciones);
    await permite('ana', borrar, jwt('oauth', 5));
    assert.equal((await db.query('select 1 from auth.users where id = $1', [ID.ana])).rows.length, 0);
    assert.equal((await db.query('select 1 from sitios where creado_por is null')).rows.length, 1);
    assert.equal((await permite('ana', 'delete from storage.objects')).cambios, 3, 'debe poder limpiar sus fotos');
});

test('quien sale del comité pierde el acceso al instante', async () => {
    await permite('coord', `select quitar_miembro('${ID.beto}')`);
    assert.equal((await permite('beto', 'select * from miembros')).filas.length, 0);
    await niega('beto', altaSitio(), PERMISO);
});
