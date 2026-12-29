import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { como } = await nuevaBase();

test('un visitante no puede saber qué cuenta registró', async () => {
    const { filas } = await como('ana', altaSitio());
    await como('ana', `insert into conteos (sitio_id, fecha, vivos) values ('${filas[0].id}', '2026-12-20', 14)`);
    for (const tabla of ['sitios', 'conteos']) {
        for (const columnas of ['creado_por', '*']) assert.match((await como(null, `select ${columnas} from ${tabla}`)).error, /permission denied/);
        assert.match((await como(null, `select id from ${tabla} where creado_por = '${ID.ana}'`)).error, /permission denied/);
        assert.equal((await como('beto', `select creado_por from ${tabla}`)).filas[0].creado_por, ID.ana);
    }
});

test('las columnas que pide la página sí son públicas', async () => {
    const ruta = new URL('../js/sitios.js', import.meta.url);
    if (!fs.existsSync(ruta)) return;
    const columnas = fs.readFileSync(ruta, 'utf8').match(/COLUMNAS_SITIO = '([^']+)'/)[1];
    assert.equal((await como(null, `select ${columnas} from sitios`)).filas.length, 1);
    assert.equal((await como(null, 'select id, fecha, vivos from conteos')).filas.length, 1);
});
