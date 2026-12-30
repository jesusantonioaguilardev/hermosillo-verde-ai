import test from 'node:test';
import assert from 'node:assert/strict';
import { almacenFalso, baseFalsa, evento, json, manejador, ruta } from './ayudas.mjs';

const ok = data => ({ data, error: null });
const falla = (code, message = 'x') => ({ data: null, error: { code, message } });
const clave = (carpeta, n) => `${carpeta}/${ruta(carpeta, n)}`;
const pagina = (carpeta, desde, cuantas) => ({ prefijo: `${carpeta}/`, claves: Array.from({ length: cuantas }, (_, i) => clave(carpeta, desde + i)) });
// Una base que considera "sin registro" las rutas con número par.
const pares = (args) => ok(args.rutas.filter(r => Number(r.split('/')[1].slice(0, 8)) % 2 === 0).map(ruta => ({ ruta })));

test('/limpiar: quien no es coordinación recibe un rechazo y no se lista ni se borra nada', async () => {
    const almacen = almacenFalso({ paginas: [pagina('reportes', 1, 10)] });
    const { manejar } = manejador({ base: baseFalsa({ fotos_sin_registro: falla('42501', 'Solo un coordinador puede limpiar las fotos') }), almacen });
    const r = await manejar(evento('/limpiar'));
    assert.equal(r.statusCode, 403);
    assert.equal(almacen.hecho.listados.length, 0, 'ni siquiera lista el bucket');
    assert.equal(almacen.hecho.borrados.length, 0);
    assert.equal((await manejar(evento('/limpiar', {}, { token: null }))).statusCode, 401);
});

test('/limpiar: borra solo lo que la base dice que no tiene registro, y solo archivos de más de una hora', async () => {
    const ahora = 1_800_000_000_000;
    const almacen = almacenFalso({ paginas: [pagina('reportes', 1, 6), pagina('perfiles', 1, 4)] });
    const { manejar } = manejador({ base: baseFalsa({ fotos_sin_registro: pares }), almacen, ahora: () => ahora });
    const r = await manejar(evento('/limpiar'));
    assert.deepEqual(json(r), { revisados: 10, borradas: 5, fallidas: 0, parcial: false });
    assert.deepEqual(almacen.hecho.borrados.sort(), [2, 4, 6].map(n => clave('reportes', n)).concat([2, 4].map(n => clave('perfiles', n))).sort());
    for (const l of almacen.hecho.listados) assert.equal(l.opciones.antesDe.getTime(), ahora - 3_600_000, 'solo archivos con más de una hora');
});

test('/limpiar: con más de 1000 archivos se revisan todas las páginas y ninguna llamada pasa de 1000 rutas', async () => {
    const paginas = [pagina('reportes', 1, 1000), pagina('reportes', 1001, 1000), pagina('reportes', 2001, 500), pagina('perfiles', 1, 1000), pagina('perfiles', 1001, 3)];
    const almacen = almacenFalso({ paginas });
    const base = baseFalsa({ fotos_sin_registro: pares });
    const { manejar } = manejador({ base, almacen });
    const r = json(await manejar(evento('/limpiar')));
    assert.equal(r.revisados, 3503);
    assert.equal(r.borradas, 1250 + 501);
    const preguntas = base.llamadas.filter(l => l.nombre === 'fotos_sin_registro' && l.args.rutas.length);
    assert.equal(preguntas.length, 5, 'una pregunta por página');
    assert.ok(preguntas.every(p => p.args.rutas.length <= 1000));
    assert.ok(almacen.hecho.borrados.includes(clave('reportes', 2500)), 'también las de la última página');
});

test('/limpiar: si la base falla o responde algo inesperado en cualquier página, no se borra nada', async () => {
    const paginas = [pagina('reportes', 1, 1000), pagina('reportes', 1001, 1000), pagina('perfiles', 1, 10)];
    const respuestas = {
        'falla a la mitad': (args, n) => n.cuenta++ === 2 ? falla('XX000') : pares(args),
        'devuelve una ruta que no se pidió': (args, n) => ok([...pares(args).data, { ruta: ruta('reportes', 99999) }]),
        'devuelve algo que no es una lista': () => ok({ rutas: [] }),
        'devuelve filas sin forma': (args) => ok([{ otra: 'cosa' }]),
        'devuelve texto': () => ok('borrar todo'),
        'se cae la conexión': () => falla('')
    };
    for (const [nombre, f] of Object.entries(respuestas)) {
        const estado = { cuenta: 0 };
        const almacen = almacenFalso({ paginas });
        const base = baseFalsa({ fotos_sin_registro: args => args.rutas.length ? f(args, estado) : ok([]) });
        const { manejar } = manejador({ base, almacen });
        const r = await manejar(evento('/limpiar'));
        assert.ok(r.statusCode >= 400, `${nombre}: debe fallar (dio ${r.statusCode})`);
        assert.equal(almacen.hecho.borrados.length, 0, `${nombre}: no debe borrar nada`);
    }
});

test('/limpiar: ignora lo que no tiene la forma de una foto y reporta lo que S3 no pudo borrar', async () => {
    const raras = { prefijo: 'reportes/', claves: ['reportes/', 'reportes/nota.txt', `reportes/${ruta('reportes', 2)}`, 'reportes/../x.jpg'] };
    const almacen = almacenFalso({ paginas: [raras], borrarFalla: [clave('reportes', 2)] });
    const base = baseFalsa({ fotos_sin_registro: pares });
    const { manejar } = manejador({ base, almacen });
    const r = json(await manejar(evento('/limpiar')));
    assert.deepEqual(almacen.hecho.borrados, [clave('reportes', 2)]);
    assert.equal(r.fallidas, 1);
    assert.deepEqual(base.llamadas.filter(l => l.args?.rutas?.length)[0].args.rutas, [ruta('reportes', 2)], 'a la base solo llegan rutas con forma de foto');
});

test('/limpiar: pone un tope a los archivos revisados por llamada', async () => {
    const paginas = Array.from({ length: 25 }, (_, i) => pagina('reportes', i * 1000 + 1, 1000));
    const almacen = almacenFalso({ paginas });
    const { manejar } = manejador({ base: baseFalsa({ fotos_sin_registro: pares }), almacen });
    const r = json(await manejar(evento('/limpiar')));
    assert.equal(r.parcial, true);
    assert.equal(r.revisados, 20_000);
});
