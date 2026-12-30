import test from 'node:test';
import assert from 'node:assert/strict';
import { altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const sitio = (await como('ana', altaSitio())).filas[0].id;
const permite = async (quien, sql) => { const r = await como(quien, sql); assert.equal(r.error, undefined, r.error); return r; };
const niega = async (quien, sql, motivo) => assert.match((await como(quien, sql)).error ?? 'SE PERMITIÓ', motivo);
const ESPERA = /La foto todavía se está procesando\. Intenta en unos minutos\./;
const rutas = lista => `array[${lista.map(r => `'${r}'`)}]::text[]`;
const nuevaFoto = async () => (await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta;
const ver = (quien, foto) => permite(quien, `select * from fotos_visibles('reportes', ${rutas([foto])})`).then(r => r.filas.length);
const envejecer = (foto, minutos) => db.query(`update privado.fotos set creado_en = now() - interval '${minutos} minutes' where ruta = $1`, [foto]);

test('una foto de reporte recién autorizada no la ve nadie, ni el comité, ni coordinación', async () => {
    const foto = await nuevaFoto();
    await db.query('insert into reportes (sitio_id, estado, foto_path) values ($1, $2, $3)', [sitio, 'bien', foto]);
    for (const quien of [null, 'extrano', 'ana', 'coord']) assert.equal(await ver(quien, foto), 0, `${quien} no debe verla todavía`);
    await envejecer(foto, 5);
    assert.equal(await ver('ana', foto), 0, 'a los 5 minutos todavía puede estar vigente el formulario');
    await envejecer(foto, 7);
    assert.equal(await ver('ana', foto), 1, 'pasados los 6 minutos, el comité la ve');
    assert.equal(await ver(null, foto), 0, 'un visitante solo la ve revisada');
});

test('un reporte con una foto reciente no se puede publicar; con una foto vieja, sí', async () => {
    const foto = await nuevaFoto();
    const { rows: [{ id }] } = await db.query('insert into reportes (sitio_id, estado, foto_path) values ($1, $2, $3) returning id', [sitio, 'bien', foto]);
    for (const quien of ['ana', 'coord']) await niega(quien, `update reportes set revisado = true where id = '${id}'`, ESPERA);
    assert.equal((await db.query('select revisado from reportes where id = $1', [id])).rows[0].revisado, false);
    await envejecer(foto, 5);
    await niega('ana', `update reportes set revisado = true where id = '${id}'`, ESPERA);
    await envejecer(foto, 7);
    assert.equal((await permite('ana', `update reportes set revisado = true where id = '${id}'`)).cambios, 1);
    assert.equal(await ver(null, foto), 1, 'ya publicada, la ve cualquiera');
});

test('un reporte sin foto se publica de inmediato, y descartar un reporte con foto reciente siempre se puede', async () => {
    const { rows: [{ id: sinFoto }] } = await db.query("insert into reportes (sitio_id, estado) values ($1, 'bien') returning id", [sitio]);
    assert.equal((await permite('ana', `update reportes set revisado = true where id = '${sinFoto}'`)).cambios, 1);
    const foto = await nuevaFoto();
    const { rows: [{ id }] } = await db.query('insert into reportes (sitio_id, estado, foto_path) values ($1, $2, $3) returning id', [sitio, 'bien', foto]);
    assert.equal((await permite('ana', `delete from reportes where id = '${id}'`)).cambios, 1);
    assert.equal((await permite('ana', `select olvidar_fotos('reportes', ${rutas([foto])})`)).filas[0].olvidar_fotos, 1, 'y su foto se puede borrar');
});

test('quien reemplaza el archivo después de la revisión no puede: la revisión espera a que venza el formulario', async () => {
    // La línea de tiempo del abuso: sube la foto, el comité la acepta, el visitante reemplaza el archivo con el mismo formulario.
    // El formulario dura 5 minutos; la foto no es visible ni publicable hasta los 6. Dentro de ese lapso no hay nada que aceptar.
    const foto = await nuevaFoto();
    const { rows: [{ id }] } = await db.query('insert into reportes (sitio_id, estado, foto_path) values ($1, $2, $3) returning id', [sitio, 'bien', foto]);
    for (const minuto of [0, 1, 3, 4.9, 5.5]) {
        await envejecer(foto, minuto);
        assert.equal(await ver('ana', foto), 0, `minuto ${minuto}: no se ve`);
        await niega('ana', `update reportes set revisado = true where id = '${id}'`, ESPERA);
    }
    await envejecer(foto, 6.1);
    assert.equal(await ver('ana', foto), 1);
    assert.equal((await permite('ana', `update reportes set revisado = true where id = '${id}'`)).cambios, 1);
});

test('las fotos de perfil no esperan: el comité las ve de inmediato', async () => {
    const foto = (await permite('ana', "select autorizar_subida('perfiles') as ruta")).filas[0].ruta;
    assert.equal((await permite('beto', `select * from fotos_visibles('perfiles', ${rutas([foto])})`)).filas.length, 1);
    assert.equal((await permite('ana', `select * from fotos_visibles('perfiles', ${rutas([foto])})`)).filas.length, 1);
});

test('nadie puede ejecutar el trigger por su cuenta', async () => {
    for (const quien of [null, 'ana']) await niega(quien, 'select privado.esperar_foto_antes_de_publicar()', /permission denied/);
});
