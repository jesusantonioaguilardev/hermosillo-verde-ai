import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const sitio = (await como('ana', altaSitio())).filas[0].id;
const otro = (await como('ana', altaSitio())).filas[0].id;
const subir = (quien, id) => como(quien, `select autorizar_subida('reportes', '${id}') as ruta`);
const permite = async (quien, sql) => { const r = await como(quien, sql); assert.equal(r.error, undefined); return r; };
const niega = async (quien, sql, motivo) => assert.match((await como(quien, sql)).error ?? 'SE PERMITIÓ', motivo);
const rutas = lista => `array[${lista.map(r => `'${r}'`)}]`;
let enviadas;

test('cada sitio acepta 20 fotos por hora, con o sin cuenta', async () => {
    enviadas = [];
    for (let i = 0; i < 20; i++) enviadas.push((await subir(i % 2 ? null : 'extrano', sitio)).filas[0].ruta);
    assert.match((await subir(null, sitio)).error, /muchas fotos/);
    assert.match((await subir('ana', sitio)).error, /muchas fotos/, 'el tope es por sitio, no por persona');
    assert.equal((await subir(null, otro)).error, undefined, 'el tope es por sitio');
    await db.query("update privado.fotos set creado_en = now() - interval '2 hours'");
    assert.equal((await subir(null, sitio)).error, undefined, 'pasada la hora se puede otra vez');
});

test('la ruta la decide el servidor y solo hay fotos de sitios que existen', async () => {
    for (const ruta of enviadas) assert.match(ruta, new RegExp(`^${sitio}/[0-9a-f-]{36}\\.jpg$`));
    assert.equal(new Set(enviadas).size, 20, 'ninguna se repite');
    await niega(null, "select autorizar_subida('reportes', 'no-existe')", /No existe ese sitio/);
    await niega(null, "select autorizar_subida('reportes')", /No existe ese sitio/);
    await niega(null, `select autorizar_subida('otra', '${sitio}')`, /Carpeta no válida/);
});

test('nadie toca el registro de fotos por su cuenta', async () => {
    for (const quien of [null, 'ana', 'coord']) {
        for (const sql of ['select * from privado.fotos', "insert into privado.fotos (carpeta, ruta) values ('reportes', 'x/y.jpg')", 'delete from privado.fotos']) {
            await niega(quien, sql, /permission denied/);
        }
    }
});

test('se piden como máximo 50 fotos por vez', async () => {
    const muchas = Array.from({ length: 51 }, (_, i) => `${sitio}/${i}.jpg`);
    for (const f of ['fotos_visibles', 'fotos_borrables']) await niega('ana', `select * from ${f}('reportes', ${rutas(muchas)})`, /como máximo 50/);
    await permite(null, `select * from fotos_visibles('reportes', ${rutas(muchas.slice(0, 50))})`);
});

test('solo el comité borra fotos de reportes, y solo se olvidan las que puede borrar', async () => {
    const ruta = (await subir(null, otro)).filas[0].ruta;
    await niega(null, `select olvidar_fotos('reportes', ${rutas([ruta])})`, /permission denied/);
    assert.equal((await permite('extrano', `select olvidar_fotos('reportes', ${rutas([ruta])})`)).filas[0].olvidar_fotos, 0);
    assert.equal((await permite('ana', `select * from fotos_borrables('reportes', ${rutas([ruta])})`)).filas.length, 1);
    assert.equal((await permite('ana', `select olvidar_fotos('reportes', ${rutas([ruta])})`)).filas[0].olvidar_fotos, 1);
});

test('coordinación ve solo las fotos que nadie usa', async () => {
    const usada = (await db.query('select ruta from privado.fotos where ruta like $1 order by creado_en, ruta limit 1', [`${sitio}/%`])).rows[0].ruta;
    await db.query("update privado.fotos set creado_en = now() - interval '2 hours' where ruta = $1", [usada]);
    await como(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', '${usada}')`);
    await db.query("insert into privado.fotos (carpeta, ruta, creado_en) values ('perfiles', $1, now() - interval '2 hours')", [`${ID.beto}/vieja.jpg`]);
    const { filas } = await permite('coord', 'select * from fotos_sin_uso()');
    const lista = filas.map(f => f.ruta);
    assert.ok(!lista.includes(usada), 'la del reporte no');
    assert.ok(lista.includes(`${ID.beto}/vieja.jpg`), 'la de perfil sin dueño sí');
    assert.equal(filas.length, 21, '19 del primer sitio, 1 del segundo y 1 de perfil');
    assert.equal((await permite('ana', 'select * from fotos_sin_uso()')).filas.length, 0);
    await niega(null, 'select * from fotos_sin_uso()', /permission denied/);
});

test('al olvidar una foto, el reporte que la usaba se queda sin ella', async () => {
    const usada = (await db.query('select foto_path from reportes where foto_path is not null')).rows[0].foto_path;
    await permite('ana', `select olvidar_fotos('reportes', ${rutas([usada])})`);
    assert.equal((await db.query('select foto_path from reportes')).rows[0].foto_path, null);
});
