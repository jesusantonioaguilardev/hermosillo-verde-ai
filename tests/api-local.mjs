// Prueba los permisos por la Data API de la pila local, como visitante, cuenta sin alta, miembro y coordinador.
// No es parte de "npm test": necesita Docker y la pila en marcha. Uso, desde la raíz del repositorio:
//   aws amplifygen3 local run                  (arranca la pila y aplica migrations/)
//   node tests/api-local.mjs
// Crea cuentas y datos de prueba con correo @prueba.local y espera una base recién reiniciada. Para reiniciarla (antes y después):
//   aws amplifygen3 local db query "drop schema if exists privado cascade"; aws amplifygen3 local reset --yes
// Con --env preview corre contra el backend de preview en AWS y al terminar borra lo que creó:
//   node tests/api-local.mjs --env preview     (antes de crear cuentas reales: supone que nadie más coordina)
// No usa aws amplifygen3 db query para probar permisos: esa vía entra como administrador y se salta la RLS.
import { randomBytes } from 'node:crypto';
import { borrarCuentas, conectar } from './ambiente.mjs';

const { nube, aws, url: URL_BASE, clave: CLAVE_PUBLICA } = conectar();

const corrida = randomBytes(3).toString('hex');
const contrasena = randomBytes(12).toString('base64url'); // al azar, solo vive en esta ejecución
const correo = nombre => `${corrida}-${nombre}@prueba.local`;
const gente = { ana: 'comite', beto: 'comite', coord: 'coordinador', extrano: null };
const sesion = {}; // nombre -> { token, id }

async function entrar(nombre) {
    const cabeceras = { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' };
    const r = await fetch(`${URL_BASE}/auth/sign-in/email`, { method: 'POST', headers: cabeceras, body: JSON.stringify({ email: correo(nombre), password: contrasena }) });
    if (!r.ok) throw new Error(`No pude iniciar sesión como ${nombre}: ${r.status}`);
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const id = (await r.json()).user.id;
    const t = await fetch(`${URL_BASE}/auth/token`, { headers: { apikey: CLAVE_PUBLICA, cookie } });
    sesion[nombre] = { token: (await t.json()).token, id };
}

// quien: null (visitante) o el nombre de una cuenta. Devuelve { estado, datos }.
async function api(quien, metodo, ruta, cuerpo, extra = {}) {
    const cabeceras = { apikey: CLAVE_PUBLICA, 'content-type': 'application/json', ...extra };
    if (quien) cabeceras.authorization = `Bearer ${sesion[quien].token}`;
    const r = await fetch(`${URL_BASE}/rest/${ruta}`, { method: metodo, headers: cabeceras, body: cuerpo && JSON.stringify(cuerpo) });
    const texto = await r.text();
    let datos = texto; try { datos = JSON.parse(texto); } catch { /* respuesta vacía */ }
    return { estado: r.status, datos };
}
const ver = { Prefer: 'return=representation' };
const rpc = (quien, nombre, argumentos = {}) => api(quien, 'POST', `rpc/${nombre}`, argumentos);

let bien = 0, mal = 0;
async function caso(titulo, f) {
    try { await f(); bien++; console.log(`  ok   ${titulo}`); } catch (e) { mal++; console.log(`  FALLA ${titulo}\n       ${String(e.message).split('\n').join('\n       ')}`); }
}
function esperar(cond, mensaje) { if (!cond) throw new Error(mensaje); }
const rechazado = (r, que) => esperar(r.estado >= 400, `${que}: se permitió (${r.estado} ${JSON.stringify(r.datos).slice(0, 120)})`);
const codigo = r => r.datos?.code;
const SITIO = { nombre: 'Parque de prueba', lat: 29.08, lng: -110.96, fecha: '2026-11-28', comite: 'Comité A', mezquite: 10, torote: 5 };

// ---------- Preparación ----------
for (const [nombre, rol] of Object.entries(gente)) {
    aws(['backend', 'user', 'create', '--email', correo(nombre), '--name', nombre, '--email-verified'], contrasena);
    if (rol) aws(['db', 'query', `select privado.alta_miembro('${correo(nombre)}', '${nombre}', '${rol}')`]);
    await entrar(nombre);
}
const filas = r => (Array.isArray(r.datos) ? r.datos.length : 0);
const exito = (r, que) => esperar(r.estado < 300, `${que}: ${r.estado} ${JSON.stringify(r.datos).slice(0, 160)}`);
let s1, s2;
console.log('\nMiembros registran');
await caso('un miembro registra un sitio y la autoría sale de su sesión', async () => {
    const r = await api('ana', 'POST', 'sitios', SITIO, ver); exito(r, 'insertar');
    s1 = r.datos[0].id; esperar(r.datos[0].creado_por === sesion.ana.id, 'creado_por no es el de la sesión');
    rechazado(await api('ana', 'POST', 'sitios', { ...SITIO, creado_por: sesion.beto.id }), 'enviar creado_por');
});
await caso('un miembro registra un conteo y la base rechaza más vivos que plantados', async () => {
    exito(await api('ana', 'POST', 'conteos', { sitio_id: s1, fecha: '2026-12-20', vivos: 14 }), 'conteo');
    const r = await api('ana', 'POST', 'conteos', { sitio_id: s1, fecha: '2026-12-21', vivos: 99 });
    esperar(codigo(r) === 'P0001' && /más árboles vivos/.test(r.datos.message), `mensaje: ${JSON.stringify(r.datos)}`);
});
await caso('un segundo miembro registra otro sitio', async () => {
    const r = await api('beto', 'POST', 'sitios', { ...SITIO, nombre: 'Plaza de prueba' }, ver); exito(r, 'insertar'); s2 = r.datos[0].id;
});

console.log('\nVisitante');
await caso('ve sitios y conteos públicos, con la consulta anidada de la página', async () => {
    const r = await api(null, 'GET', `sitios?select=id,nombre,arboles,conteos(id,fecha,vivos)&id=eq.${s1}`);
    exito(r, 'leer'); esperar(r.datos[0].conteos.length === 1, 'sin conteos');
});
await caso('no puede pedir creado_por ni todas las columnas', async () => {
    for (const ruta of ['sitios?select=creado_por', 'sitios?select=*', 'conteos?select=creado_por', 'sitios?select=id,conteos(creado_por)']) {
        const r = await api(null, 'GET', ruta); esperar(codigo(r) === '42501', `${ruta}: ${r.estado} ${JSON.stringify(r.datos).slice(0, 100)}`);
    }
});
await caso('no puede leer miembros, bitácora ni sus datos', async () => {
    rechazado(await api(null, 'GET', 'miembros?select=*'), 'miembros');
    for (const f of ['ver_bitacora', 'mis_datos', 'fotos_sin_uso']) rechazado(await rpc(null, f), f);
    rechazado(await rpc(null, 'cambiar_rol', { miembro: sesion.ana.id, nuevo_rol: 'coordinador' }), 'cambiar_rol');
});
await caso('no llega al esquema privado', async () => {
    for (const t of ['bitacora', 'fotos']) rechazado(await api(null, 'GET', `${t}?select=*`, undefined, { 'Accept-Profile': 'privado' }), `privado.${t}`);
});
await caso('no registra sitios ni conteos', async () => {
    rechazado(await api(null, 'POST', 'sitios', SITIO), 'sitio');
    rechazado(await api(null, 'POST', 'conteos', { sitio_id: s1, fecha: '2026-12-22', vivos: 1 }), 'conteo');
});
await caso('envía un reporte sin revisar, que no puede leer; uno ya revisado lo rechaza', async () => {
    exito(await api(null, 'POST', 'reportes', { sitio_id: s1, estado: 'bien', comentario: 'texto privado' }), 'reporte');
    rechazado(await api(null, 'POST', 'reportes', { sitio_id: s1, estado: 'bien', revisado: true }), 'reporte ya revisado');
    esperar(filas(await api(null, 'GET', 'reportes?select=*')) === 0, 'vio un reporte sin revisar');
});
await caso('informativo: forma del error cuando la RLS rechaza una inserción', async () => {
    const r = await api('extrano', 'POST', 'sitios', SITIO);
    console.log(`       estado ${r.estado}, ${JSON.stringify(r.datos).slice(0, 140)}`);
    rechazado(r, 'sitio de cuenta sin alta');
});
await caso('el tope de 20 reportes por sitio y hora se aplica en el servidor', async () => {
    let r; for (let i = 0; i < 20; i++) r = await api(null, 'POST', 'reportes', { sitio_id: s2, estado: 'bien' });
    exito(r, 'reporte 20'); r = await api(null, 'POST', 'reportes', { sitio_id: s2, estado: 'bien' });
    esperar(codigo(r) === 'P0001' && /muchos reportes/.test(r.datos.message), `reporte 21: ${r.estado} ${JSON.stringify(r.datos)}`);
});

console.log('\nCuenta sin alta en miembros (se trata como visitante)');
await caso('no registra, no ve perfiles ni reportes sin revisar, y su alta de perfil no existe', async () => {
    rechazado(await api('extrano', 'POST', 'conteos', { sitio_id: s1, fecha: '2026-12-23', vivos: 1 }), 'conteo');
    esperar(filas(await api('extrano', 'GET', 'miembros?select=*')) === 0, 'vio perfiles');
    esperar(filas(await api('extrano', 'GET', 'reportes?select=*')) === 0, 'vio reportes sin revisar');
    esperar((await rpc('extrano', 'mis_datos')).datos.perfil === null, 'tiene perfil');
    esperar(filas(await rpc('extrano', 'ver_bitacora')) === 0, 'vio la bitácora');
});
await caso('no corrige ni borra nada: cambia 0 filas sin error', async () => {
    const a = await api('extrano', 'PATCH', `sitios?id=eq.${s1}`, { nombre: 'Cambiado' }, ver);
    const b = await api('extrano', 'DELETE', `sitios?id=eq.${s1}`, undefined, ver);
    esperar(filas(a) === 0 && filas(b) === 0, `a=${a.estado} b=${b.estado}`);
});
await caso('sí puede enviar un reporte, como cualquier visitante', async () => {
    exito(await api('extrano', 'POST', 'reportes', { sitio_id: s1, estado: 'danado' }), 'reporte');
});

console.log('\nMiembro');
await caso('corrige lo suyo, no lo de otro, y no borra', async () => {
    esperar(filas(await api('ana', 'PATCH', `sitios?id=eq.${s1}`, { nombre: 'Parque corregido' }, ver)) === 1, 'no corrigió lo suyo');
    esperar(filas(await api('ana', 'PATCH', `sitios?id=eq.${s2}`, { nombre: 'Ajeno' }, ver)) === 0, 'corrigió lo ajeno');
    esperar(filas(await api('ana', 'DELETE', `sitios?id=eq.${s1}`, undefined, ver)) === 0, 'borró un sitio');
});
await caso('revisa reportes y los ve; ve perfiles sin correos', async () => {
    esperar(filas(await api('ana', 'GET', 'reportes?select=*')) > 0, 'no ve reportes sin revisar');
    const r = await api('ana', 'PATCH', `reportes?sitio_id=eq.${s1}`, { revisado: true }, ver); esperar(filas(r) === 2, `revisó ${filas(r)}`);
    const m = await api('ana', 'GET', 'miembros?select=*'); esperar(filas(m) === 3 && !JSON.stringify(m.datos).includes('@'), 'perfiles');
});
await caso('edita su perfil, pero no su rol ni la foto de otra persona', async () => {
    esperar(filas(await api('ana', 'PATCH', `miembros?usuario_id=eq.${sesion.ana.id}`, { nombre: 'Ana María' }, ver)) === 1, 'perfil');
    rechazado(await api('ana', 'PATCH', `miembros?usuario_id=eq.${sesion.ana.id}`, { rol: 'coordinador' }), 'rol');
    rechazado(await api('ana', 'PATCH', `miembros?usuario_id=eq.${sesion.ana.id}`, { foto_path: `${sesion.beto.id}/a.jpg` }), 'foto ajena');
});
await caso('no cambia roles ni ve la bitácora', async () => {
    const r = await rpc('ana', 'cambiar_rol', { miembro: sesion.beto.id, nuevo_rol: 'coordinador' });
    esperar(/Solo un coordinador/.test(r.datos.message), JSON.stringify(r.datos));
    esperar(filas(await rpc('ana', 'ver_bitacora')) === 0, 'vio la bitácora');
});

console.log('\nCoordinador');
await caso('corrige lo de cualquiera y ve la bitácora sin comentarios', async () => {
    esperar(filas(await api('coord', 'PATCH', `sitios?id=eq.${s2}`, { nombre: 'Plaza corregida' }, ver)) === 1, 'no corrigió');
    const b = await rpc('coord', 'ver_bitacora'); esperar(filas(b) > 0, 'bitácora vacía');
    esperar(!JSON.stringify(b.datos).includes('texto privado'), 'la bitácora trae un comentario');
});
await caso('cambia roles y siempre queda alguien en coordinación', async () => {
    exito(await rpc('coord', 'cambiar_rol', { miembro: sesion.beto.id, nuevo_rol: 'coordinador' }), 'ascender');
    exito(await rpc('coord', 'cambiar_rol', { miembro: sesion.beto.id, nuevo_rol: 'comite' }), 'regresar');
    const r = await rpc('coord', 'cambiar_rol', { miembro: sesion.coord.id, nuevo_rol: 'comite' });
    esperar(codigo(r) === 'P0001' && /al menos un coordinador/.test(r.datos.message), JSON.stringify(r.datos));
    const q = await rpc('coord', 'quitar_miembro', { miembro: sesion.coord.id });
    esperar(/al menos un coordinador/.test(q.datos.message), JSON.stringify(q.datos));
});
await caso('borra sitios, con sus conteos', async () => {
    esperar(filas(await api('coord', 'DELETE', `sitios?id=eq.${s1}`, undefined, ver)) === 1, 'no borró');
    esperar(filas(await api(null, 'GET', `conteos?select=id&sitio_id=eq.${s1}`)) === 0, 'quedaron conteos');
});

console.log('\nFotos');
let ruta;
await caso('un visitante pide ruta, y solo se ve la foto cuando el reporte se revisa', async () => {
    const a = await rpc(null, 'autorizar_subida', { carpeta: 'reportes', sitio: s2 }); exito(a, 'autorizar'); ruta = a.datos;
    esperar(ruta.startsWith(`${s2}/`) && ruta.endsWith('.jpg'), `ruta: ${ruta}`);
    rechazado(await api(null, 'POST', 'reportes', { sitio_id: s2, estado: 'bien', foto_path: `${s2}/inventada.jpg` }), 'ruta inventada');
    await api('ana', 'PATCH', `reportes?sitio_id=eq.${s2}`, { revisado: true }); // los 20 de la prueba anterior ya no estorban
    const hora = await api(null, 'GET', `reportes?select=id&sitio_id=eq.${s2}&revisado=eq.false`); esperar(filas(hora) === 0, 'quedó algo sin revisar');
});
await caso('recién subida, la foto de un reporte no la ve ni la publica nadie (el resto lo prueba functions/test/nube.mjs)', async () => {
    // El tope por hora de reportes ya se agotó en s2, así que el reporte con foto va en un sitio nuevo.
    const n = (await api('ana', 'POST', 'sitios', { ...SITIO, nombre: 'Sitio de fotos' }, ver)).datos[0].id;
    const f = (await rpc(null, 'autorizar_subida', { carpeta: 'reportes', sitio: n })).datos;
    exito(await api(null, 'POST', 'reportes', { sitio_id: n, estado: 'bien', foto_path: f }), 'reporte con foto');
    const pedir = quien => rpc(quien, 'fotos_visibles', { carpeta: 'reportes', rutas: [f] });
    esperar(filas(await pedir(null)) === 0 && filas(await pedir('extrano')) === 0, 'la vio un visitante');
    esperar(filas(await pedir('ana')) === 0, 'el comité la vio antes de que venciera el formulario de subida');
    const p = await api('ana', 'PATCH', `reportes?sitio_id=eq.${n}`, { revisado: true });
    esperar(codigo(p) === 'P0001' && /todavía se está procesando/.test(p.datos.message), `publicar: ${JSON.stringify(p.datos)}`);
    rechazado(await rpc(null, 'fotos_borrables', { carpeta: 'reportes', rutas: [f] }), 'borrables de visitante');
});
await caso('las fotos de perfil: solo miembros suben, y el tope es 3', async () => {
    rechazado(await rpc(null, 'autorizar_subida', { carpeta: 'perfiles' }), 'visitante');
    rechazado(await rpc('extrano', 'autorizar_subida', { carpeta: 'perfiles' }), 'cuenta sin alta');
    for (let i = 0; i < 3; i++) exito(await rpc('ana', 'autorizar_subida', { carpeta: 'perfiles' }), `foto ${i + 1}`);
    const r = await rpc('ana', 'autorizar_subida', { carpeta: 'perfiles' }); esperar(/3 fotos de perfil/.test(r.datos.message), JSON.stringify(r.datos));
});

console.log('\nQuitar a alguien del comité');
await caso('pierde el acceso al instante, con la misma sesión', async () => {
    exito(await api('beto', 'POST', 'sitios', SITIO), 'antes de quitarlo');
    exito(await rpc('coord', 'quitar_miembro', { miembro: sesion.beto.id }), 'quitar');
    rechazado(await api('beto', 'POST', 'sitios', SITIO), 'después de quitarlo');
    esperar(filas(await api('beto', 'GET', 'miembros?select=*')) === 0, 'sigue viendo perfiles');
});

console.log('\nCuentas: el registro está cerrado');
await caso('nadie se registra solo, pero coordinación sí crea cuentas con "user create"', async () => {
    const r = await fetch(`${URL_BASE}/auth/sign-up/email`, { method: 'POST', headers: { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' },
        body: JSON.stringify({ email: correo('intruso'), name: 'intruso', password: `${contrasena}-x` }) });
    const cuerpo = await r.json();
    esperar(r.status === 400 && cuerpo.code === 'EMAIL_PASSWORD_SIGN_UP_DISABLED', `sign-up: ${r.status} ${JSON.stringify(cuerpo)}`);
    esperar(!JSON.parse(aws(['backend', 'user', 'list', '--email', correo('intruso')])).Total, 'el registro creó una cuenta');
    esperar(JSON.parse(aws(['backend', 'user', 'list', '--email', correo('ana')])).Total === 1, 'user create no dejó la cuenta');
});
await caso('las contraseñas de menos de 10 caracteres se rechazan', async () => {
    let error = '';
    try { aws(['backend', 'user', 'create', '--email', correo('corta'), '--email-verified'], 'Corta1234'); } catch (e) { error = String(e.stderr); }
    esperar(/at least 10 characters/.test(error), `esperaba rechazo: ${error.slice(0, 160)}`);
});

// En la nube no hay "reset": se borra lo que creó esta corrida. En local queda, como siempre, hasta reiniciar la base.
if (nube) {
    const propios = Object.values(sesion).map(s => s.id).join(',');
    await api('coord', 'DELETE', `sitios?creado_por=in.(${propios})`, undefined, ver);
    const quedan = borrarCuentas(aws, ['ana', 'beto', 'extrano', 'coord'].map(correo));
    console.log(quedan.length ? `\nQUEDAN cuentas por borrar: ${quedan.join(', ')} (la única coordinación no se puede borrar hasta que haya otra)` : '\nCuentas de prueba borradas');
}

console.log(`\n${bien} bien, ${mal} con fallas`);
process.exit(mal ? 1 : 0);
