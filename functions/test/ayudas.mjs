// Piezas falsas para probar el manejador sin red: una base que responde lo que se le diga y un almacén que anota lo que se le pide.
import { crearManejador } from '../src/manejador.mjs';

export const SITIO = '11111111-1111-4111-8111-111111111111';
export const FOTO = '22222222-2222-4222-8222-222222222222';
export const TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c3VhcmlvIn0.firma-de-prueba-123';
export const ID = 'cuentaDePrueba123';
export const ruta = (carpeta, n = 1) => `${carpeta === 'reportes' ? SITIO : ID}/${String(n).padStart(8, '0')}-2222-4222-8222-222222222222.jpg`;

export const evento = (rutaUrl, cuerpo = {}, { token = TOKEN, metodo = 'POST', crudo } = {}) => ({
    rawPath: rutaUrl,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    requestContext: { http: { method: metodo } },
    body: crudo ?? JSON.stringify(cuerpo),
    isBase64Encoded: false
});
export const json = r => JSON.parse(r.body);

export function baseFalsa(respuestas = {}) {
    const llamadas = [];
    const fabrica = token => ({
        rpc: async (nombre, args) => {
            llamadas.push({ nombre, args, token });
            const f = respuestas[nombre];
            if (!f) return { data: null, error: { code: 'XX000', message: `sin respuesta para ${nombre}` } };
            return typeof f === 'function' ? f(args, token) : f;
        },
        coordinadoresExcepto: async id => {
            llamadas.push({ nombre: 'coordinadoresExcepto', args: { id }, token });
            return respuestas.coordinadoresExcepto ?? { data: [], error: null };
        }
    });
    fabrica.llamadas = llamadas;
    return fabrica;
}

export function almacenFalso({ paginas = [], borrarFalla = [] } = {}) {
    const hecho = { firmas: [], lecturas: [], borrados: [], listados: [] };
    return {
        hecho,
        async firmarSubida(p) { hecho.firmas.push(p); return { url: 'https://bucket.test/', campos: { key: p.clave } }; },
        async firmarLectura(p) { hecho.lecturas.push(p); return `https://bucket.test/${p.clave}?firma=1`; },
        async *paginas(prefijo, opciones) {
            hecho.listados.push({ prefijo, opciones });
            for (const p of paginas.filter(x => x.prefijo === prefijo)) yield { total: p.claves.length, claves: p.claves };
        },
        async borrar(claves) {
            hecho.borrados.push(...claves);
            return { borradas: claves.filter(k => !borrarFalla.includes(k)), fallidas: claves.filter(k => borrarFalla.includes(k)) };
        }
    };
}

export function manejador({ base, almacen = almacenFalso(), verificarClave = async () => 'ok', eliminarCuenta = async () => {}, ...resto } = {}) {
    const registros = [];
    const manejar = crearManejador({ almacen, abrirBase: base, verificarClave, eliminarCuenta, registrar: x => registros.push(x), ...resto });
    return { manejar, registros, almacen };
}
