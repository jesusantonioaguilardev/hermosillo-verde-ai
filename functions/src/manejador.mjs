// Las cinco operaciones de la función de fotos. Todas son POST con cuerpo JSON.
// PostgreSQL decide; esta función solo firma, borra y relaciona. La carpeta y la ruta de cada foto salen siempre de
// lo que devuelve la base, nunca de lo que escriba el navegador.
import { CARPETAS, FORMA_RUTA, FORMA_SITIO, FORMA_USUARIO, MAX_RUTAS, SUBIR_SEGUNDOS, claveS3, esCarpeta } from './reglas.mjs';

const SESION_TERMINO = 'Tu sesión terminó. Vuelve a entrar.';
const MAX_CUERPO = 8192;
const MAX_REVISADOS = 20_000; // archivos que /limpiar revisa por llamada
const UNA_HORA = 3_600_000;

class Rechazo extends Error {
    constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}

// Cómo contar al navegador lo que respondió la base. Solo pasan los mensajes que escribimos en las migraciones.
function rechazoDeBase(error) {
    if (error.code === 'invalid_credential') return new Rechazo(401, SESION_TERMINO);
    if (error.code === '42501') return new Rechazo(403, 'Tu cuenta no tiene permiso para hacer esto.');
    if (error.code === 'P0001' && typeof error.message === 'string') return new Rechazo(400, error.message.slice(0, 200));
    return new Rechazo(502, 'El servicio de datos no respondió bien. Intenta de nuevo en un minuto.');
}
async function consultar(promesa) {
    const { data, error } = await promesa;
    if (error) throw rechazoDeBase(error);
    return data;
}

function leerCuerpo(event) {
    const crudo = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
    if (Buffer.byteLength(crudo) > MAX_CUERPO) throw new Rechazo(413, 'La petición es demasiado grande.');
    let cuerpo;
    try { cuerpo = JSON.parse(crudo); } catch (e) { throw new Rechazo(400, 'La petición no es válida.'); }
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) throw new Rechazo(400, 'La petición no es válida.');
    return cuerpo;
}

function leerToken(event, requerido) {
    const cabecera = event.headers?.authorization;
    if (!cabecera) {
        if (requerido) throw new Rechazo(401, SESION_TERMINO);
        return null;
    }
    const m = /^Bearer ([A-Za-z0-9._-]{10,4096})$/.exec(cabecera);
    if (!m) throw new Rechazo(401, SESION_TERMINO);
    return m[1];
}

function leerCarpeta(cuerpo) {
    if (!esCarpeta(cuerpo.carpeta)) throw new Rechazo(400, 'La petición no es válida.');
    return cuerpo.carpeta;
}

function leerRutas(cuerpo, carpeta) {
    const { rutas } = cuerpo;
    if (!Array.isArray(rutas) || rutas.length < 1 || rutas.length > MAX_RUTAS || !rutas.every(r => typeof r === 'string' && FORMA_RUTA[carpeta].test(r))) {
        throw new Rechazo(400, 'La petición no es válida.');
    }
    return [...new Set(rutas)];
}

// La base devuelve filas { ruta }. Solo se aceptan rutas que se pidieron y que tienen la forma esperada.
function rutasDevueltas(datos, pedidas, carpeta) {
    const pedidasSet = new Set(pedidas);
    if (!Array.isArray(datos)) throw new Rechazo(502, 'El servicio de datos respondió algo inesperado.');
    return datos.map(fila => {
        if (!fila || typeof fila.ruta !== 'string' || !pedidasSet.has(fila.ruta) || !FORMA_RUTA[carpeta].test(fila.ruta)) {
            throw new Rechazo(502, 'El servicio de datos respondió algo inesperado.');
        }
        return fila.ruta;
    });
}

export function crearManejador({ almacen, abrirBase, verificarClave, eliminarCuenta, ahora = Date.now, subirSegundos = SUBIR_SEGUNDOS, verSegundos = {}, registrar = console.log }) {
    async function subir(event) {
        const cuerpo = leerCuerpo(event);
        const carpeta = leerCarpeta(cuerpo);
        const sitio = cuerpo.sitio ?? null;
        if (sitio !== null && !(typeof sitio === 'string' && FORMA_SITIO.test(sitio))) throw new Rechazo(400, 'La petición no es válida.');
        const base = abrirBase(leerToken(event, false));
        const ruta = await consultar(base.rpc('autorizar_subida', { carpeta, sitio }));
        // La ruta la genera la base. Si no tiene la forma esperada, no se firma nada.
        if (typeof ruta !== 'string' || !FORMA_RUTA[carpeta].test(ruta) || (carpeta === 'reportes' && !ruta.startsWith(`${sitio}/`))) {
            throw new Rechazo(502, 'El servicio de datos respondió algo inesperado.');
        }
        const { url, campos } = await almacen.firmarSubida({ clave: claveS3(carpeta, ruta), maximo: CARPETAS[carpeta].maximo, segundos: subirSegundos });
        return { ruta, url, campos };
    }

    async function ver(event) {
        const cuerpo = leerCuerpo(event);
        const carpeta = leerCarpeta(cuerpo);
        const pedidas = leerRutas(cuerpo, carpeta);
        const base = abrirBase(leerToken(event, carpeta !== 'reportes'));
        const permitidas = rutasDevueltas(await consultar(base.rpc('fotos_visibles', { carpeta, rutas: pedidas })), pedidas, carpeta);
        const enlaces = {};
        for (const ruta of permitidas) enlaces[ruta] = await almacen.firmarLectura({ clave: claveS3(carpeta, ruta), segundos: verSegundos[carpeta] ?? CARPETAS[carpeta].verSegundos });
        return { fotos: enlaces };
    }

    // Borra el archivo y, solo si se borró, le dice a la base que olvide el registro.
    async function borrar(event) {
        const cuerpo = leerCuerpo(event);
        const carpeta = leerCarpeta(cuerpo);
        const pedidas = leerRutas(cuerpo, carpeta);
        const base = abrirBase(leerToken(event, true));
        const permitidas = rutasDevueltas(await consultar(base.rpc('fotos_borrables', { carpeta, rutas: pedidas })), pedidas, carpeta);
        if (!permitidas.length) return { borradas: 0, fallidas: 0 };
        const { borradas, fallidas } = await almacen.borrar(permitidas.map(r => claveS3(carpeta, r)));
        const rutasBorradas = borradas.map(k => k.slice(carpeta.length + 1));
        if (rutasBorradas.length) await consultar(base.rpc('olvidar_fotos', { carpeta, rutas: rutasBorradas }));
        return { borradas: borradas.length, fallidas: fallidas.length };
    }

    // Solo coordinación. Lista los archivos del bucket de más de una hora, pregunta a la base cuáles no tienen registro
    // vigente y los borra. Primero revisa TODAS las páginas: si la base falla o responde algo inesperado, no se borra nada.
    async function limpiar(event) {
        leerCuerpo(event);
        const base = abrirBase(leerToken(event, true));
        for (const carpeta of Object.keys(CARPETAS)) {
            // Sondeo sin rutas: la base rechaza a quien no sea coordinación antes de listar nada.
            rutasDevueltas(await consultar(base.rpc('fotos_sin_registro', { carpeta, rutas: [] })), [], carpeta);
        }
        const antesDe = new Date(ahora() - UNA_HORA);
        const sobrantes = [];
        let revisados = 0;
        let parcial = false;
        for (const carpeta of Object.keys(CARPETAS)) {
            for await (const pagina of almacen.paginas(`${carpeta}/`, { antesDe })) {
                revisados += pagina.total;
                const rutas = pagina.claves.map(k => k.slice(carpeta.length + 1)).filter(r => FORMA_RUTA[carpeta].test(r));
                if (rutas.length) {
                    const datos = await consultar(base.rpc('fotos_sin_registro', { carpeta, rutas }));
                    sobrantes.push(...rutasDevueltas(datos, rutas, carpeta).map(r => claveS3(carpeta, r)));
                }
                if (revisados >= MAX_REVISADOS) { parcial = true; break; }
            }
            if (parcial) break;
        }
        const { borradas, fallidas } = await almacen.borrar(sobrantes);
        return { revisados, borradas: borradas.length, fallidas: fallidas.length, parcial };
    }

    async function borrarFotosDe(id) {
        const claves = [];
        for await (const pagina of almacen.paginas(`perfiles/${id}/`)) claves.push(...pagina.claves);
        const { fallidas } = await almacen.borrar(claves);
        if (fallidas.length) throw new Error('quedaron fotos');
    }

    // La identidad sale del token (la valida la base), nunca de lo que mande el navegador. Cada intento cuenta para el tope.
    async function borrarCuenta(event) {
        const cuerpo = leerCuerpo(event);
        if (typeof cuerpo.clave !== 'string' || !cuerpo.clave || cuerpo.clave.length > 256) throw new Rechazo(400, 'Escribe tu contraseña.');
        const base = abrirBase(leerToken(event, true));
        const datos = await consultar(base.rpc('mis_datos'));
        const id = datos?.id;
        const correo = datos?.correo;
        if (typeof id !== 'string' || !FORMA_USUARIO.test(id) || typeof correo !== 'string' || !correo) {
            throw new Rechazo(502, 'El servicio de datos respondió algo inesperado.');
        }
        await consultar(base.rpc('registrar_intento_borrado'));
        let resultado;
        try {
            resultado = await verificarClave({ correo, contrasena: cuerpo.clave, idEsperado: id });
        } catch (e) {
            throw new Rechazo(502, 'No se pudo comprobar la contraseña. Intenta de nuevo en un minuto.');
        }
        if (resultado !== 'ok') throw new Rechazo(400, 'La contraseña no es correcta.');
        if (datos.perfil?.rol === 'coordinador') {
            const otros = await consultar(base.coordinadoresExcepto(id));
            if (!Array.isArray(otros)) throw new Rechazo(502, 'El servicio de datos respondió algo inesperado.');
            if (!otros.length) throw new Rechazo(409, 'Debe quedar al menos un coordinador. Nombra a otra persona primero.');
        }
        try {
            await eliminarCuenta(id);
        } catch (e) {
            throw new Rechazo(502, 'No se pudo borrar la cuenta. Tu cuenta sigue activa: intenta de nuevo.');
        }
        // Si esto falla, la cuenta ya no existe y la base olvidó sus fotos: /limpiar encuentra los archivos sobrantes.
        let fotos = 'borradas';
        try { await borrarFotosDe(id); } catch (e) { fotos = 'pendientes'; }
        return { ok: true, fotos };
    }

    const operaciones = { '/subir': subir, '/ver': ver, '/borrar': borrar, '/limpiar': limpiar, '/borrar-cuenta': borrarCuenta };

    return async function manejador(event) {
        const inicio = ahora();
        const op = Object.hasOwn(operaciones, event?.rawPath) ? event.rawPath : 'desconocida';
        let estado = 500;
        let causa;
        try {
            if (event?.requestContext?.http?.method !== 'POST') throw new Rechazo(405, 'Método no permitido.');
            if (op === 'desconocida') throw new Rechazo(404, 'No existe.');
            const cuerpo = await operaciones[op](event);
            estado = 200;
            return responder(200, cuerpo);
        } catch (e) {
            if (e instanceof Rechazo) {
                estado = e.estado;
                return responder(e.estado, { mensaje: e.message });
            }
            causa = typeof e?.name === 'string' ? e.name.slice(0, 40) : 'desconocida'; // nunca el mensaje: podría traer enlaces o datos
            return responder(500, { mensaje: 'No se pudo completar. Intenta de nuevo.' });
        } finally {
            // Solo la operación, el estado y el tiempo. Sin tokens, contraseñas, comentarios ni enlaces firmados.
            registrar(JSON.stringify({ op, estado, ms: ahora() - inicio, ...(causa && { causa }) }));
        }
    };
}

function responder(estado, cuerpo) {
    return {
        statusCode: estado,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
        body: JSON.stringify(cuerpo)
    };
}
