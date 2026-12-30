import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, TOKEN, almacenFalso, baseFalsa, evento, json, manejador, ruta } from './ayudas.mjs';

const ok = data => ({ data, error: null });
const falla = (code, message = 'x') => ({ data: null, error: { code, message } });
const miembro = (rol = 'comite') => ({ id: ID, correo: 'ana@prueba.test', perfil: { usuario_id: ID, rol } });
const CLAVE = 'una-clave-de-prueba';
const peticion = (cuerpo = { clave: CLAVE }, opciones) => evento('/borrar-cuenta', cuerpo, opciones);

function escenario({ datos = miembro(), verificar = async () => 'ok', eliminar, coordinadores, intento = ok(null), almacen } = {}) {
    const llamadas = [];
    const base = baseFalsa({ mis_datos: ok(datos), registrar_intento_borrado: intento, coordinadoresExcepto: coordinadores ?? ok([{ usuario_id: 'otro' }]) });
    const eliminados = [];
    const m = manejador({
        base,
        almacen: almacen ?? almacenFalso({ paginas: [{ prefijo: `perfiles/${ID}/`, claves: [`perfiles/${ruta('perfiles', 1)}`, `perfiles/${ruta('perfiles', 2)}`] }] }),
        verificarClave: async p => { llamadas.push(p); return verificar(p); },
        eliminarCuenta: async id => { if (eliminar) await eliminar(id); eliminados.push(id); }
    });
    return { ...m, base, llamadas, eliminados };
}

test('sin sesión, o con una sesión que la base no acepta, no se comprueba nada ni se borra', async () => {
    const e = escenario();
    assert.equal((await e.manejar(peticion({ clave: CLAVE }, { token: null }))).statusCode, 401);
    const mala = escenario({ datos: null });
    mala.base.llamadas.length = 0;
    const base = baseFalsa({ mis_datos: falla('invalid_credential') });
    const m = manejador({ base, verificarClave: async () => { throw new Error('no debe llamarse'); }, eliminarCuenta: async () => { throw new Error('no debe llamarse'); } });
    assert.equal((await m.manejar(peticion())).statusCode, 401);
    assert.equal(e.eliminados.length, 0);
});

test('la identidad sale del token: un id mandado por el navegador se ignora', async () => {
    const e = escenario();
    const r = await e.manejar(peticion({ clave: CLAVE, usuarioId: 'otraPersona', id: 'otraPersona', correo: 'otra@x.test' }));
    assert.equal(r.statusCode, 200);
    assert.deepEqual(e.eliminados, [ID]);
    assert.deepEqual(e.llamadas, [{ correo: 'ana@prueba.test', contrasena: CLAVE, idEsperado: ID }]);
    assert.equal(e.base.llamadas[0].token, TOKEN);
});

test('una contraseña incorrecta no borra nada, y cada intento se cuenta antes de comprobarla', async () => {
    const orden = [];
    const e = escenario({ verificar: async () => { orden.push('contraseña'); return 'incorrecta'; } });
    e.base.llamadas.push = new Proxy(e.base.llamadas.push, { apply: (f, t, a) => { orden.push(a[0].nombre); return Reflect.apply(f, t, a); } });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 400);
    assert.match(json(r).mensaje, /contraseña no es correcta/);
    assert.equal(e.eliminados.length, 0);
    assert.ok(orden.indexOf('registrar_intento_borrado') < orden.indexOf('contraseña'), `orden: ${orden}`);
});

test('con el tope de intentos agotado, ni siquiera se comprueba la contraseña', async () => {
    const e = escenario({ intento: falla('P0001', 'Demasiados intentos. Espera 15 minutos e intenta de nuevo') });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 400);
    assert.match(json(r).mensaje, /Demasiados intentos/);
    assert.equal(e.llamadas.length, 0);
    assert.equal(e.eliminados.length, 0);
});

test('la última persona en coordinación no puede borrarse, y se revisa antes de borrar', async () => {
    const e = escenario({ datos: miembro('coordinador'), coordinadores: ok([]) });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 409);
    assert.match(json(r).mensaje, /al menos un coordinador/);
    assert.equal(e.eliminados.length, 0);
    assert.equal(e.almacen.hecho.borrados.length, 0);
    const conOtro = escenario({ datos: miembro('coordinador') });
    assert.equal((await conOtro.manejar(peticion())).statusCode, 200);
    const sinPerfil = escenario({ datos: { id: ID, correo: 'a@x.test', perfil: null }, coordinadores: ok([]) });
    assert.equal((await sinPerfil.manejar(peticion())).statusCode, 200, 'una cuenta sin alta puede borrarse');
});

test('si el servicio de contraseñas falla, la cuenta sigue activa', async () => {
    const e = escenario({ verificar: async () => { throw new Error('caído'); } });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 502);
    assert.equal(e.eliminados.length, 0);
});

test('si el backend no puede borrar la cuenta, se avisa y no se tocan las fotos', async () => {
    const e = escenario({ eliminar: async () => { throw new Error('boom'); } });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 502);
    assert.match(json(r).mensaje, /sigue activa/);
    assert.equal(e.almacen.hecho.borrados.length, 0);
});

test('al borrar la cuenta se borran sus fotos de perfil, y solo las suyas', async () => {
    const e = escenario();
    const r = await e.manejar(peticion());
    assert.deepEqual(json(r), { ok: true, fotos: 'borradas' });
    assert.deepEqual(e.almacen.hecho.listados.map(l => l.prefijo), [`perfiles/${ID}/`]);
    assert.equal(e.almacen.hecho.borrados.length, 2);
});

test('si no se pueden borrar las fotos, la cuenta ya está borrada y se avisa que quedan pendientes', async () => {
    const almacen = almacenFalso({ paginas: [{ prefijo: `perfiles/${ID}/`, claves: [`perfiles/${ruta('perfiles', 1)}`] }], borrarFalla: [`perfiles/${ruta('perfiles', 1)}`] });
    const e = escenario({ almacen });
    const r = await e.manejar(peticion());
    assert.equal(r.statusCode, 200);
    assert.equal(json(r).fotos, 'pendientes');
    assert.deepEqual(e.eliminados, [ID]);
});

test('pide la contraseña, y rechaza contraseñas vacías, enormes o que no son texto', async () => {
    const e = escenario();
    for (const cuerpo of [{}, { clave: '' }, { clave: 12345 }, { clave: 'x'.repeat(300) }, { clave: ['a'] }]) {
        assert.equal((await e.manejar(peticion(cuerpo))).statusCode, 400, JSON.stringify(cuerpo).slice(0, 40));
    }
    assert.equal(e.eliminados.length, 0);
});

test('un id raro devuelto por la base no se usa para armar la ruta de S3', async () => {
    for (const id of ['../otra', '', 'a/b', null, 7]) {
        const e = escenario({ datos: { id, correo: 'a@x.test', perfil: null } });
        assert.equal((await e.manejar(peticion())).statusCode, 502, String(id));
        assert.equal(e.eliminados.length, 0);
    }
});
