import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const sitio = (await como('ana', altaSitio())).filas[0].id;
const permite = async (quien, sql) => { const r = await como(quien, sql); assert.equal(r.error, undefined, r.error); return r; };
const niega = async (quien, sql, motivo) => assert.match((await como(quien, sql)).error ?? 'SE PERMITIÓ', motivo);
const rutas = lista => `array[${lista.map(r => `'${r}'`)}]::text[]`;
const SUBIR = "select autorizar_subida('perfiles') as ruta";
const subirPerfil = async quien => (await permite(quien, SUBIR)).filas[0].ruta;
const envejecer = horas => db.query(`update privado.fotos set creado_en = creado_en - interval '${horas} hours'`);

test('olvidar una foto de perfil no devuelve el lugar: las autorizaciones siguen contando', async () => {
    const fotos = [];
    for (let i = 0; i < 3; i++) fotos.push(await subirPerfil('ana'));
    await niega('ana', SUBIR, /3 fotos de perfil/);
    assert.equal((await permite('ana', `select olvidar_fotos('perfiles', ${rutas(fotos)})`)).filas[0].olvidar_fotos, 3);
    // Con los 3 archivos todavía en el bucket, solo caben 3 autorizaciones más en la hora.
    for (let i = 0; i < 3; i++) await subirPerfil('ana');
    const vigentes = (await db.query("select ruta from privado.fotos where ruta like $1 and olvidada_en is null", [`${ID.ana}/%`])).rows.map(r => r.ruta);
    await permite('ana', `select olvidar_fotos('perfiles', ${rutas(vigentes)})`);
    await niega('ana', SUBIR, /muchas fotos de perfil en la última hora/);
    assert.equal((await db.query('select count(*)::int as n from privado.fotos where ruta like $1', [`${ID.ana}/%`])).rows[0].n, 6);
    await envejecer(2);
    await permite('ana', SUBIR);
});

test('cambiar la foto de perfil de forma normal sigue funcionando, varias veces', async () => {
    await envejecer(48);
    let actual = null;
    for (let i = 0; i < 4; i++) {
        const nueva = await subirPerfil('beto');
        await permite('beto', `update miembros set foto_path = '${nueva}' where usuario_id = '${ID.beto}'`);
        if (actual) {
            assert.equal((await permite('beto', `select * from fotos_borrables('perfiles', ${rutas([actual])})`)).filas.length, 1);
            assert.equal((await permite('beto', `select olvidar_fotos('perfiles', ${rutas([actual])})`)).filas[0].olvidar_fotos, 1);
        }
        actual = nueva;
    }
    assert.equal((await db.query('select foto_path from miembros where usuario_id = $1', [ID.beto])).rows[0].foto_path, actual);
    const anteriores = (await db.query("select count(*)::int as n from privado.fotos where ruta like $1 and olvidada_en is null", [`${ID.beto}/%`])).rows[0].n;
    assert.equal(anteriores, 1, 'solo queda la vigente');
});

test('olvidar fotos de reportes no reinicia el tope de 20 por sitio y hora', async () => {
    await envejecer(48);
    const lista = [];
    for (let i = 0; i < 20; i++) lista.push((await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta);
    assert.equal((await permite('ana', `select olvidar_fotos('reportes', ${rutas(lista)})`)).filas[0].olvidar_fotos, 20);
    await niega(null, `select autorizar_subida('reportes', '${sitio}')`, /muchas fotos/);
});

test('olvidar quita la foto a los reportes y perfiles que la usaban', async () => {
    await envejecer(48);
    const foto = (await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta;
    await permite(null, `insert into reportes (sitio_id, estado, foto_path) values ('${sitio}', 'bien', '${foto}')`);
    await permite('ana', `select olvidar_fotos('reportes', ${rutas([foto])})`);
    assert.equal((await db.query('select foto_path from reportes where foto_path is not null')).rows.length, 0);
});

test('fotos_sin_registro: solo coordinación, y devuelve los archivos sin registro vigente', async () => {
    await envejecer(48);
    const vigente = (await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta;
    const olvidada = (await permite(null, `select autorizar_subida('reportes', '${sitio}') as ruta`)).filas[0].ruta;
    await permite('ana', `select olvidar_fotos('reportes', ${rutas([olvidada])})`);
    const desconocida = `${sitio}/00000000-0000-4000-8000-000000000000.jpg`;
    const pedir = (quien, carpeta, lista) => como(quien, `select * from fotos_sin_registro('${carpeta}', ${rutas(lista)})`);
    const { filas } = await pedir('coord', 'reportes', [vigente, olvidada, desconocida]);
    assert.deepEqual(filas.map(f => f.ruta).sort(), [desconocida, olvidada].sort());
    assert.equal((await pedir('coord', 'perfiles', [vigente])).filas.length, 1, 'otra carpeta: no está registrada ahí');
    for (const quien of ['ana', 'extrano']) assert.match((await pedir(quien, 'reportes', [vigente])).error, /Solo un coordinador/);
    assert.match((await pedir(null, 'reportes', [vigente])).error, /permission denied/);
    assert.match((await pedir('coord', 'otra', [vigente])).error, /Carpeta no válida/);
    assert.match((await pedir('coord', 'reportes', Array.from({ length: 1001 }, (_, i) => `${sitio}/${i}.jpg`))).error, /como máximo 1000/);
    assert.equal((await pedir('coord', 'reportes', [])).filas.length, 0);
});

test('al quitar a alguien del comité, sus fotos de perfil quedan olvidadas', async () => {
    await envejecer(48);
    const foto = await subirPerfil('beto');
    await permite('coord', `select quitar_miembro('${ID.beto}')`);
    assert.ok((await db.query('select olvidada_en from privado.fotos where ruta = $1', [foto])).rows[0].olvidada_en);
    assert.equal((await permite('coord', `select * from fotos_sin_registro('perfiles', ${rutas([foto])})`)).filas.length, 1);
});

test('registrar_intento_borrado limita a 5 intentos cada 15 minutos por cuenta', async () => {
    const intento = quien => como(quien, 'select registrar_intento_borrado()');
    assert.match((await intento(null)).error, /permission denied/);
    for (let i = 0; i < 5; i++) assert.equal((await intento('extrano')).error, undefined);
    assert.match((await intento('extrano')).error, /Demasiados intentos/);
    assert.equal((await intento('coord')).error, undefined, 'el tope es por cuenta');
    await db.query("update privado.intentos_borrado set momento = momento - interval '20 minutes'");
    assert.equal((await intento('extrano')).error, undefined, 'pasados 15 minutos se puede otra vez');
    for (const sql of ['select * from privado.intentos_borrado', 'delete from privado.intentos_borrado']) {
        assert.match((await como('extrano', sql)).error, /permission denied/);
    }
});

test('mis_datos incluye el id de la cuenta', async () => {
    assert.equal((await permite('coord', 'select mis_datos() as d')).filas[0].d.id, ID.coord);
});
