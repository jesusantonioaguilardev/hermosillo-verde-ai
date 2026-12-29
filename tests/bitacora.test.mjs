import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const bien = async (...a) => { const r = await como(...a); assert.equal(r.error, undefined); return r.filas; };
const ver = () => bien('coord', 'select * from ver_bitacora()');
let sitio;

test('anota quién registró, corrigió y publicó', async () => {
    sitio = (await bien('ana', altaSitio()))[0].id;
    await bien('ana', `insert into conteos (sitio_id, fecha, vivos) values ('${sitio}', '2026-12-20', 14)`);
    await bien('coord', `update sitios set nombre = 'Parque Nuevo', mezquite = 12 where id = '${sitio}'`);
    await bien(null, `insert into reportes (sitio_id, estado, comentario) values ('${sitio}', 'bien', 'texto privado')`);
    await bien('beto', 'update reportes set revisado = true');
    const [publicado, corregido, conteo, alta] = await ver();
    assert.deepEqual([publicado.autor, publicado.accion, publicado.tabla], ['beto', 'update', 'reportes']);
    assert.deepEqual([corregido.autor, corregido.cambios], ['coord', { nombre: ['Parque', 'Parque Nuevo'], mezquite: [10, 12] }]);
    assert.deepEqual([conteo.autor, conteo.tabla], ['ana', 'conteos']);
    assert.deepEqual([alta.autor, alta.accion, alta.sitio], ['ana', 'insert', 'Parque']);
    assert.ok(!JSON.stringify(await ver()).includes('texto privado'));
});

test('del perfil solo se anota el rol', async () => {
    const antes = (await ver()).length;
    await bien('ana', `update miembros set nombre = 'Ana María', comite = 'Norte' where usuario_id = '${ID.ana}'`);
    assert.equal((await ver()).length, antes);
    await bien('coord', `select cambiar_rol('${ID.beto}', 'coordinador')`);
    assert.deepEqual((await ver())[0].cambios, { rol: ['comite', 'coordinador'] });
});

test('nadie más la ve ni la altera', async () => {
    assert.equal((await bien('ana', 'select * from ver_bitacora()')).length, 0);
    assert.match((await como(null, 'select * from ver_bitacora()')).error, /permission denied/);
    for (const quien of [null, 'ana', 'coord']) {
        for (const sql of ['select * from privado.bitacora', 'delete from privado.bitacora', "update privado.bitacora set accion = 'x'"]) {
            assert.match((await como(quien, sql)).error, /permission denied/);
        }
    }
});

test('borrar un sitio deja una sola anotación', async () => {
    const antes = (await ver()).length;
    await bien('coord', `delete from sitios where id = '${sitio}'`);
    const filas = await ver();
    assert.equal(filas.length, antes + 1);
    assert.deepEqual([filas[0].accion, filas[0].tabla, filas[0].sitio], ['delete', 'sitios', 'Parque Nuevo']);
});

test('borrar la cuenta funciona y quita la relación con la persona', async () => {
    await bien('ana', altaSitio());
    const jwt = { amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] };
    await bien('ana', 'select borrar_mi_cuenta()', { jwt });
    assert.equal((await db.query('select 1 from privado.bitacora where autor = $1', [ID.ana])).rows.length, 0);
    assert.ok(!JSON.stringify(await ver()).includes('Ana'));
});
