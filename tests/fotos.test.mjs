import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const sitio = (await como('ana', altaSitio())).filas[0].id;
const otro = (await como('ana', altaSitio())).filas[0].id;
const subir = (id, n) => como(null, `insert into storage.objects (bucket_id, name) values ('reportes', '${id}/${n}.jpg')`);

test('cada sitio acepta 20 fotos por hora', async () => {
    for (let i = 0; i < 20; i++) assert.equal((await subir(sitio, i)).error, undefined);
    assert.match((await subir(sitio, 20)).error, /row-level security/);
    assert.equal((await subir(otro, 0)).error, undefined, 'el tope es por sitio');
    await db.query("update storage.objects set created_at = now() - interval '2 hours'");
    assert.equal((await subir(sitio, 21)).error, undefined, 'pasada la hora se puede otra vez');
});

test('coordinación ve solo las fotos que nadie usa', async () => {
    await como(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', '${sitio}/0.jpg')`);
    await db.query("insert into storage.objects (bucket_id, name, created_at) values ('perfiles', $1, now() - interval '2 hours')", [`${ID.beto}/vieja.jpg`]);
    const { filas } = await como('coord', 'select * from fotos_sin_uso()');
    const rutas = filas.map(f => f.ruta);
    assert.equal(filas.length, 21); // 19 del primer sitio, 1 del segundo y 1 de perfil
    assert.ok(!rutas.includes(`${sitio}/0.jpg`), 'la del reporte no');
    assert.ok(!rutas.includes(`${sitio}/21.jpg`), 'la recién subida tampoco');
    assert.equal((await como('ana', 'select * from fotos_sin_uso()')).filas.length, 0);
    assert.match((await como(null, 'select * from fotos_sin_uso()')).error, /permission denied/);
});
