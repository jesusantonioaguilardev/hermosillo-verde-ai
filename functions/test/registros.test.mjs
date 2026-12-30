import test from 'node:test';
import assert from 'node:assert/strict';
import { FOTO, ID, SITIO, TOKEN, almacenFalso, baseFalsa, evento, manejador, ruta } from './ayudas.mjs';

const ok = data => ({ data, error: null });

test('los registros solo dicen operación, estado y tiempo: sin tokens, contraseñas, comentarios ni enlaces firmados', async () => {
    const secreta = 'contraseña-ultra-secreta-77';
    const base = baseFalsa({
        autorizar_subida: ok(ruta('reportes')), fotos_visibles: ok([{ ruta: ruta('reportes') }]), fotos_borrables: ok([{ ruta: ruta('reportes') }]),
        olvidar_fotos: ok(1), mis_datos: ok({ id: ID, correo: 'persona@privado.test', perfil: null }), registrar_intento_borrado: ok(null),
        fotos_sin_registro: () => { throw new TypeError(`falló con ${TOKEN} y ${secreta} en https://firmado.test/x?X-Amz-Signature=abc`); }
    });
    const { manejar, registros } = manejador({ base, almacen: almacenFalso(), verificarClave: async () => 'incorrecta' });
    await manejar(evento('/subir', { carpeta: 'reportes', sitio: SITIO, comentario: 'comentario privado' }));
    await manejar(evento('/ver', { carpeta: 'reportes', rutas: [ruta('reportes')] }));
    await manejar(evento('/borrar', { carpeta: 'reportes', rutas: [ruta('reportes')] }));
    await manejar(evento('/borrar-cuenta', { clave: secreta }));
    const r = await manejar(evento('/limpiar'));
    assert.equal(r.statusCode, 500, 'un error inesperado también se contiene');
    assert.ok(!r.body.includes(TOKEN) && !r.body.includes(secreta) && !r.body.includes('firmado.test'), 'ni en la respuesta');
    assert.equal(registros.length, 5);
    const todo = registros.join('\n');
    for (const prohibido of [TOKEN, secreta, 'persona@privado.test', 'comentario privado', 'X-Amz', 'firma=1', 'bucket.test', 'firmado.test', ID, SITIO, FOTO]) {
        assert.ok(!todo.includes(prohibido), `el registro trae "${prohibido}"`);
    }
    for (const linea of registros) assert.deepEqual(Object.keys(JSON.parse(linea)).filter(k => !['op', 'estado', 'ms', 'causa'].includes(k)), []);
    assert.equal(JSON.parse(registros.at(-1)).causa, 'TypeError', 'del error solo queda su tipo');
});
