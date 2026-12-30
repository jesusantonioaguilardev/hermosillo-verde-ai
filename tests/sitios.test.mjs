import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const niega = async (quien, sql, motivo) => assert.match((await como(quien, sql)).error ?? 'SE PERMITIÓ', motivo);
const sinEfecto = async (quien, sql) => assert.equal((await como(quien, sql)).cambios, 0);
const permite = async (quien, sql) => { const r = await como(quien, sql); assert.equal(r.error, undefined); return r; };
const PERMISO = /permission denied|row-level security/;
let sitio;

test('solo un miembro registra sitios', async () => {
    await niega(null, altaSitio(), PERMISO);
    await niega('extrano', altaSitio(), PERMISO);
    const { filas } = await permite('ana', altaSitio());
    assert.equal(filas[0].arboles, 15);
    sitio = filas[0].id;
    assert.equal((await db.query('select creado_por from sitios')).rows[0].creado_por, ID.ana);
});

test('la base rechaza datos imposibles', async () => {
    await niega('ana', altaSitio({ fecha: '2099-01-01' }), /futura/);
    await niega('ana', altaSitio({ mezquite: 0, torote: 0 }), /sitios_con_arboles/);
    await niega('ana', altaSitio({ lat: 19 }), /lat_check/);
    await niega('ana', altaSitio({ creado_por: ID.beto }), PERMISO);
});

test('los conteos respetan al sitio', async () => {
    const conteo = (fecha, vivos) => `insert into conteos (sitio_id, fecha, vivos) values ('${sitio}', '${fecha}', ${vivos})`;
    await niega(null, conteo('2026-12-20', 1), PERMISO);
    await niega('ana', conteo('2026-12-20', 16), /más árboles vivos/);
    await niega('ana', conteo('2026-11-01', 5), /anterior a la jornada/);
    await permite('ana', conteo('2026-12-20', 14));
    await niega('ana', conteo('2026-12-20', 14), /duplicate key/);
    await niega('ana', `update sitios set mezquite = 1 where id = '${sitio}'`, /contradice/);
});

test('cada quien corrige lo suyo y solo coordinación borra', async () => {
    await sinEfecto('beto', `update sitios set nombre = 'Otro' where id = '${sitio}'`);
    await sinEfecto('ana', 'delete from sitios');
    await sinEfecto('ana', 'delete from conteos');
});

test('un reporte queda oculto hasta que se revisa', async () => {
    const foto = (await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta;
    const rutas = `array['${foto}']`;
    await niega(null, "select autorizar_subida('reportes', 'no-existe')", /No existe ese sitio/);
    await permite(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', '${foto}')`);
    await niega(null, `insert into reportes (sitio_id, estado, revisado) values ('${sitio}', 'bien', true)`, PERMISO);
    await niega(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', 'otro/a.jpg')`, /foto_del_sitio/);
    await niega(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', '${sitio}/sin-registrar.jpg')`, /reportes_foto_registrada/);
    for (const quien of [null, 'extrano']) {
        assert.equal((await permite(quien, 'select id from reportes')).filas.length, 0);
        assert.equal((await permite(quien, `select * from fotos_visibles('reportes', ${rutas})`)).filas.length, 0);
    }
    assert.equal((await permite('ana', `select * from fotos_visibles('reportes', ${rutas})`)).filas.length, 0, 'recién subida, ni el comité la ve');
    await db.query("update privado.fotos set creado_en = now() - interval '7 minutes'");
    assert.equal((await permite('ana', `select * from fotos_visibles('reportes', ${rutas})`)).filas.length, 1, 'pasada la espera, el comité ve la foto sin revisar');
    await niega(null, 'update reportes set revisado = true', PERMISO);
    await permite('beto', 'update reportes set revisado = true');
    assert.equal((await permite(null, 'select id from reportes')).filas.length, 1);
    assert.equal((await permite(null, `select * from fotos_visibles('reportes', ${rutas})`)).filas.length, 1);
});

test('hay un tope de reportes por hora', async () => {
    const reporte = `insert into reportes (sitio_id, estado) values ('${sitio}', 'bien')`;
    for (let i = 0; i < 19; i++) await permite(null, reporte);
    await niega(null, reporte, /muchos reportes/);
});

test('coordinación sí borra un sitio', async () => {
    assert.equal((await permite('coord', 'delete from sitios')).cambios, 1);
});
