import test from 'node:test';
import assert from 'node:assert/strict';
import { FOTO, ID, SITIO, TOKEN, almacenFalso, baseFalsa, evento, json, manejador, ruta } from './ayudas.mjs';

const ok = data => ({ data, error: null });
const falla = (code, message = 'x') => ({ data: null, error: { code, message } });

test('solo acepta POST, a una ruta conocida y con un cuerpo JSON pequeño', async () => {
    const { manejar } = manejador({ base: baseFalsa() });
    assert.equal((await manejar(evento('/subir', {}, { metodo: 'GET' }))).statusCode, 405);
    assert.equal((await manejar(evento('/otra', {}))).statusCode, 404);
    assert.equal((await manejar(evento('/subir', {}, { crudo: 'no es json' }))).statusCode, 400);
    assert.equal((await manejar(evento('/subir', {}, { crudo: '[1,2]' }))).statusCode, 400);
    assert.equal((await manejar(evento('/subir', {}, { crudo: JSON.stringify({ x: 'a'.repeat(9000) }) }))).statusCode, 413);
    assert.equal((await manejar(evento('/subir', { carpeta: '__proto__' }))).statusCode, 400);
});

test('/subir: la ruta sale de la base, nunca del navegador, y el POST fija tipo y tamaño de cada carpeta', async () => {
    for (const [carpeta, maximo] of [['reportes', 1_048_576], ['perfiles', 204_800]]) {
        const base = baseFalsa({ autorizar_subida: ok(ruta(carpeta)) });
        const { manejar, almacen } = manejador({ base });
        const r = await manejar(evento('/subir', { carpeta, sitio: carpeta === 'reportes' ? SITIO : null, ruta: 'otra/ruta.jpg', clave: 'x', Key: 'y' }));
        assert.equal(r.statusCode, 200);
        assert.equal(json(r).ruta, ruta(carpeta));
        assert.deepEqual(almacen.hecho.firmas, [{ clave: `${carpeta}/${ruta(carpeta)}`, maximo, segundos: 300 }]);
        assert.deepEqual(base.llamadas[0].args, { carpeta, sitio: carpeta === 'reportes' ? SITIO : null }, 'a la base solo llegan carpeta y sitio');
    }
});

test('/subir: si la base devuelve una ruta rara, no se firma nada', async () => {
    for (const rara of [null, 42, '../../etc/passwd', `${SITIO}/x.jpg`, `otro-sitio/${FOTO}.jpg`, `${FOTO}/${FOTO}.jpg`, `${SITIO}/${FOTO}.png`]) {
        const { manejar, almacen } = manejador({ base: baseFalsa({ autorizar_subida: ok(rara) }) });
        const r = await manejar(evento('/subir', { carpeta: 'reportes', sitio: SITIO }));
        assert.equal(r.statusCode, 502, String(rara));
        assert.equal(almacen.hecho.firmas.length, 0);
    }
});

test('/subir: un visitante puede reportar sin token, y se rechazan sitios o carpetas inválidos', async () => {
    const base = baseFalsa({ autorizar_subida: ok(ruta('reportes')) });
    const { manejar } = manejador({ base });
    assert.equal((await manejar(evento('/subir', { carpeta: 'reportes', sitio: SITIO }, { token: null }))).statusCode, 200);
    assert.equal(base.llamadas[0].token, null, 'sin token, la base lo trata como visitante');
    assert.equal((await manejar(evento('/subir', { carpeta: 'reportes', sitio: "x'; drop table" }))).statusCode, 400);
    assert.equal((await manejar(evento('/subir', { carpeta: 'documentos' }))).statusCode, 400);
});

test('/subir: reenvía el token de quien pide, y traduce los rechazos de la base', async () => {
    const casos = [['42501', 403, /no tiene permiso/], ['invalid_credential', 401, /Tu sesión terminó/], ['P0001', 400, /ya recibió muchas fotos/], ['XX000', 502, /no respondió bien/], ['', 502, /no respondió bien/]];
    for (const [code, estado, mensaje] of casos) {
        const base = baseFalsa({ autorizar_subida: falla(code, 'Este sitio ya recibió muchas fotos en la última hora') });
        const { manejar, almacen } = manejador({ base });
        const r = await manejar(evento('/subir', { carpeta: 'perfiles' }));
        assert.equal(r.statusCode, estado, code);
        assert.match(json(r).mensaje, mensaje);
        assert.equal(base.llamadas[0].token, TOKEN);
        assert.equal(almacen.hecho.firmas.length, 0);
    }
    const sinFiltrar = manejador({ base: baseFalsa({ autorizar_subida: falla('XX000', 'detalle interno con https://x.test/secreto') }) });
    const r = await sinFiltrar.manejar(evento('/subir', { carpeta: 'perfiles' }));
    assert.ok(!r.body.includes('secreto'), 'no se devuelven errores internos');
});

test('/ver: solo firma lo que la base deja ver, con la duración de cada carpeta', async () => {
    for (const [carpeta, segundos] of [['reportes', 3600], ['perfiles', 600]]) {
        const visible = ruta(carpeta, 1), oculta = ruta(carpeta, 2);
        const base = baseFalsa({ fotos_visibles: ok([{ ruta: visible }]) });
        const { manejar, almacen } = manejador({ base });
        const r = await manejar(evento('/ver', { carpeta, rutas: [visible, oculta] }));
        assert.equal(r.statusCode, 200);
        assert.deepEqual(Object.keys(json(r).fotos), [visible]);
        assert.deepEqual(almacen.hecho.lecturas, [{ clave: `${carpeta}/${visible}`, segundos }]);
    }
});

test('/ver: rutas mal formadas, demasiadas, o una respuesta de la base con rutas que no se pidieron', async () => {
    const { manejar, almacen } = manejador({ base: baseFalsa({ fotos_visibles: ok([{ ruta: ruta('reportes', 9) }]) }) });
    assert.equal((await manejar(evento('/ver', { carpeta: 'reportes', rutas: ['../x.jpg'] }))).statusCode, 400);
    assert.equal((await manejar(evento('/ver', { carpeta: 'reportes', rutas: [] }))).statusCode, 400);
    assert.equal((await manejar(evento('/ver', { carpeta: 'reportes', rutas: Array.from({ length: 51 }, (_, i) => ruta('reportes', i)) }))).statusCode, 400);
    assert.equal((await manejar(evento('/ver', { carpeta: 'reportes', rutas: [ruta('reportes', 1)] }))).statusCode, 502, 'la base devolvió otra ruta');
    assert.equal(almacen.hecho.lecturas.length, 0);
    const sinToken = manejador({ base: baseFalsa({ fotos_visibles: ok([]) }) });
    assert.equal((await sinToken.manejar(evento('/ver', { carpeta: 'perfiles', rutas: [ruta('perfiles')] }, { token: null }))).statusCode, 401, 'las fotos de perfil piden sesión');
    assert.equal((await sinToken.manejar(evento('/ver', { carpeta: 'reportes', rutas: [ruta('reportes')] }, { token: null }))).statusCode, 200);
});

test('/borrar: borra solo lo que la base permite y olvida solo lo que de verdad se borró', async () => {
    const [a, b, c] = [1, 2, 3].map(n => ruta('reportes', n));
    const base = baseFalsa({ fotos_borrables: ok([{ ruta: a }, { ruta: b }]), olvidar_fotos: ok(1) });
    const { manejar, almacen } = manejador({ base, almacen: almacenFalso({ borrarFalla: [`reportes/${b}`] }) });
    const r = await manejar(evento('/borrar', { carpeta: 'reportes', rutas: [a, b, c] }));
    assert.deepEqual(json(r), { borradas: 1, fallidas: 1 });
    assert.deepEqual(almacen.hecho.borrados, [`reportes/${a}`, `reportes/${b}`]);
    assert.deepEqual(base.llamadas.find(l => l.nombre === 'olvidar_fotos').args, { carpeta: 'reportes', rutas: [a] });
    assert.equal((await manejar(evento('/borrar', { carpeta: 'reportes', rutas: [a] }, { token: null }))).statusCode, 401);
});

test('/borrar: si la base no permite ninguna, no toca S3 ni la base', async () => {
    const base = baseFalsa({ fotos_borrables: ok([]) });
    const { manejar, almacen } = manejador({ base });
    assert.deepEqual(json(await manejar(evento('/borrar', { carpeta: 'perfiles', rutas: [ruta('perfiles')] }))), { borradas: 0, fallidas: 0 });
    assert.equal(almacen.hecho.borrados.length, 0);
    assert.ok(!base.llamadas.some(l => l.nombre === 'olvidar_fotos'));
});
