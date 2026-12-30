// Prueba la función de fotos por red, tal como la usa la página. Sirve para comprobar en AWS lo que en local no se puede:
// CORS, bucket privado, solo HTTPS, permisos de IAM y borrado de cuentas con permisos de administrador reales.
// No es parte de "npm test". Desde la raíz del repositorio:
//   FOTOS_URL=<FotosUrl> ORIGEN_PAGINA=<dirección de preview> node functions/test/nube.mjs --env preview
// Sin --env usa la pila local, con functions/test/servidor-local.mjs corriendo, y omite lo que solo existe en AWS.
// Tarda unos 7 minutos: espera a que venza el formulario de subida (--sin-espera omite esa parte).
// Crea cuentas @prueba.local y un sitio, y los borra al terminar.
import { randomBytes } from 'node:crypto';
import { borrarCuentas, conectar } from '../../tests/ambiente.mjs';

const { nube, aws, url: BACKEND, clave: CLAVE_PUBLICA } = conectar();
const FOTOS = (process.env.FOTOS_URL ?? 'http://localhost:3002').replace(/\/+$/, '');
const ORIGEN = process.env.ORIGEN_PAGINA ?? 'http://localhost:8080';
const ESPERAR = !process.argv.includes('--sin-espera');
const corrida = randomBytes(3).toString('hex');
const contrasena = randomBytes(12).toString('base64url'); // al azar, solo vive en esta ejecución
const correo = n => `${corrida}-${n}@prueba.local`;
const gente = { ana: 'comite', borrable: 'comite', extrano: null, coord: 'coordinador' };
const sesion = {};

let bien = 0, mal = 0, omitidos = 0;
async function caso(titulo, f) {
    try { await f(); bien++; console.log(`  ok     ${titulo}`); } catch (e) { mal++; console.log(`  FALLA  ${titulo}\n         ${String(e.message).slice(0, 300)}`); }
}
const enNube = (titulo, f) => { if (nube) return caso(titulo, f); omitidos++; console.log(`  omite  ${titulo} (solo en AWS)`); };
const esperar = (cond, mensaje) => { if (!cond) throw new Error(mensaje); };

async function entrar(nombre) {
    const cabeceras = { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' };
    const r = await fetch(`${BACKEND}/auth/sign-in/email`, { method: 'POST', headers: cabeceras, body: JSON.stringify({ email: correo(nombre), password: contrasena }) });
    if (!r.ok) throw new Error(`No pude iniciar sesión como ${nombre}: ${r.status}`);
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const id = (await r.json()).user.id;
    const t = await fetch(`${BACKEND}/auth/token`, { headers: { apikey: CLAVE_PUBLICA, cookie } });
    sesion[nombre] = { token: (await t.json()).token, id };
}
async function base(quien, metodo, ruta, cuerpo) {
    const r = await fetch(`${BACKEND}/rest/${ruta}`, { method: metodo, body: cuerpo && JSON.stringify(cuerpo),
        headers: { apikey: CLAVE_PUBLICA, 'content-type': 'application/json', Prefer: 'return=representation', ...(quien && { authorization: `Bearer ${sesion[quien].token}` }) } });
    return { estado: r.status, datos: await r.json().catch(() => null) };
}
async function funcion(ruta, cuerpo, quien) {
    const r = await fetch(`${FOTOS}${ruta}`, { method: 'POST', headers: { origin: ORIGEN, 'content-type': 'application/json', ...(quien && { authorization: `Bearer ${sesion[quien].token}` }) }, body: JSON.stringify(cuerpo) });
    return { estado: r.status, ...(await r.json().catch(() => ({}))) };
}
async function enviar(firma, { bytes = 3000, campos = {} } = {}) {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...firma.campos, ...campos })) f.append(k, v);
    f.append('file', new Blob([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes - 4, 7)])], { type: 'image/jpeg' }), 'foto.jpg');
    return (await fetch(firma.url, { method: 'POST', body: f })).status;
}
const preflight = async (url, origen, cabecera) => (await fetch(url, { method: 'OPTIONS', headers: { origin: origen, 'access-control-request-method': 'POST', ...(cabecera && { 'access-control-request-headers': cabecera }) } })).headers.get('access-control-allow-origin');
const firmar = quien => funcion('/subir', { carpeta: 'reportes', sitio }, quien);
const verFoto = (quien, ruta) => funcion('/ver', { carpeta: 'reportes', rutas: [ruta] }, quien);

let sitio, foto, autorizada;
const creadas = [];
try {
    for (const [nombre, rol] of Object.entries(gente)) {
        aws(['backend', 'user', 'create', '--email', correo(nombre), '--name', nombre, '--email-verified'], contrasena);
        creadas.push(correo(nombre));
        if (rol) aws(['db', 'query', `select privado.alta_miembro('${correo(nombre)}', '${nombre}', '${rol}')`]);
        await entrar(nombre);
    }
    const alta = await base('ana', 'POST', 'sitios', { nombre: 'Parque de prueba', lat: 29.08, lng: -110.96, fecha: '2026-11-28', comite: 'Prueba', mezquite: 1 });
    sitio = alta.datos?.[0]?.id;
    if (!sitio) throw new Error(`No se pudo crear el sitio de prueba: ${alta.estado} ${JSON.stringify(alta.datos)}`);

    console.log('\nSubir');
    await caso('un visitante sube una foto y S3 rechaza otro tamaño, otro tipo y otra ruta', async () => {
        autorizada = Date.now();
        foto = await firmar();
        esperar(foto.estado === 200, JSON.stringify(foto));
        esperar(await enviar(foto) === 204, 'la subida válida falló');
        esperar(await enviar(foto, { bytes: 1_048_577 }) >= 400, 'aceptó más de 1 MB');
        esperar(await enviar(foto, { campos: { 'Content-Type': 'text/html' } }) >= 400, 'aceptó otro tipo');
        esperar(await enviar(foto, { campos: { key: `reportes/${sitio}/otra.jpg` } }) >= 400, 'aceptó otra ruta');
    });
    await caso('las fotos de perfil piden ser del comité', async () => {
        esperar((await funcion('/subir', { carpeta: 'perfiles' })).estado >= 400, 'visitante');
        esperar((await funcion('/subir', { carpeta: 'perfiles' }, 'extrano')).estado >= 400, 'cuenta sin alta');
        const f = await funcion('/subir', { carpeta: 'perfiles' }, 'borrable');
        esperar(f.estado === 200 && await enviar(f) === 204, `miembro: ${JSON.stringify(f).slice(0, 120)}`);
    });

    console.log('\nBucket y direcciones');
    await enNube('el bucket es privado: sin enlace firmado no se lee ni se lista', async () => {
        const raiz = foto.url.replace(/\/+$/, '');
        for (const u of [`${raiz}/${foto.campos.key}`, `${raiz}/?list-type=2`]) esperar((await fetch(u)).status === 403, u.split('/').slice(3).join('/'));
    });
    await enNube('el bucket rechaza http://', async () => {
        const r = await fetch(`${foto.url.replace('https://', 'http://').replace(/\/+$/, '')}/${foto.campos.key}`, { redirect: 'manual' });
        esperar(r.status === 403, `respondió ${r.status}`);
    });
    await caso('la función acepta solo la dirección de la página', async () => {
        esperar(await preflight(`${FOTOS}/subir`, ORIGEN, 'content-type,authorization') === ORIGEN, 'rechazó la página');
        esperar(!await preflight(`${FOTOS}/subir`, 'https://otro-sitio.example', 'content-type'), 'aceptó otro sitio');
    });
    await enNube('el bucket acepta solo la dirección de la página', async () => {
        esperar(await preflight(foto.url, ORIGEN) === ORIGEN, 'rechazó la página');
        esperar(!await preflight(foto.url, 'https://otro-sitio.example'), 'aceptó otro sitio');
    });

    console.log('\nRevisión del comité');
    await caso('durante la espera nadie ve ni publica la foto', async () => {
        const r = await fetch(`${BACKEND}/rest/reportes`, { method: 'POST', headers: { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' }, body: JSON.stringify({ sitio_id: sitio, estado: 'bien', foto_path: foto.ruta }) });
        esperar(r.ok, `reporte: ${r.status}`);
        for (const quien of [undefined, 'extrano', 'ana', 'coord']) {
            const v = await verFoto(quien, foto.ruta);
            esperar(v.estado === 200 && !Object.keys(v.fotos).length, `${quien ?? 'visitante'} la vio`);
        }
        const p = await base('ana', 'PATCH', `reportes?sitio_id=eq.${sitio}`, { revisado: true });
        esperar(/todavía se está procesando/.test(p.datos?.message), JSON.stringify(p.datos));
    });
    if (ESPERAR) {
        await caso('pasada la espera: el formulario venció, solo el comité la ve, y al aceptarla la ve cualquiera', async () => {
            const falta = autorizada + 375_000 - Date.now();
            console.log(`         esperando ${Math.round(falta / 1000)} segundos...`);
            await new Promise(r => setTimeout(r, Math.max(falta, 0)));
            for (const quien of ['ana', 'extrano', 'coord']) await entrar(quien);
            esperar(await enviar(foto) >= 400, 'el formulario vencido sirvió');
            esperar(!Object.keys((await verFoto(undefined, foto.ruta)).fotos).length, 'visitante la vio sin aceptar');
            esperar((await verFoto('ana', foto.ruta)).fotos[foto.ruta], 'el comité no la ve');
            const p = await base('ana', 'PATCH', `reportes?sitio_id=eq.${sitio}`, { revisado: true });
            esperar(p.datos?.length === 1, JSON.stringify(p.datos));
            const enlace = (await verFoto(undefined, foto.ruta)).fotos[foto.ruta];
            esperar(enlace && (await fetch(enlace)).status === 200, 'aceptada, el visitante no la ve');
        });
    } else { omitidos++; console.log('  omite  pasada la espera (--sin-espera)'); }

    console.log('\nBorrar');
    await caso('un visitante no borra; limpiar es solo de coordinación', async () => {
        esperar((await funcion('/borrar', { carpeta: 'reportes', rutas: [foto.ruta] })).estado === 401, 'visitante borró');
        const r = await funcion('/borrar', { carpeta: 'reportes', rutas: [foto.ruta] }, 'extrano');
        esperar(r.borradas === 0, `cuenta sin alta: ${JSON.stringify(r)}`);
        for (const quien of [undefined, 'extrano', 'ana']) esperar((await funcion('/limpiar', {}, quien)).estado >= 400, `${quien ?? 'visitante'} limpió`);
        const l = await funcion('/limpiar', {}, 'coord');
        esperar(l.estado === 200 && l.fallidas === 0, JSON.stringify(l));
    });
    await caso('el comité borra la foto y su archivo', async () => {
        const r = await funcion('/borrar', { carpeta: 'reportes', rutas: [foto.ruta] }, 'ana');
        esperar(r.borradas === 1 && r.fallidas === 0, JSON.stringify(r));
        esperar(!Object.keys((await verFoto('ana', foto.ruta)).fotos).length, 'sigue visible');
    });
    await caso('borrar la cuenta pide la contraseña correcta y funciona', async () => {
        esperar((await funcion('/borrar-cuenta', { clave: 'no-es-esta-clave' }, 'borrable')).estado === 400, 'aceptó otra contraseña');
        const r = await funcion('/borrar-cuenta', { clave: contrasena }, 'borrable');
        esperar(r.ok && r.fotos === 'borradas', JSON.stringify(r));
        esperar(!JSON.parse(aws(['backend', 'user', 'list', '--email', correo('borrable')])).Total, 'la cuenta sigue ahí');
        creadas.splice(creadas.indexOf(correo('borrable')), 1);
    });
} finally {
    console.log('\nLimpieza');
    if (sitio && sesion.coord) {
        const r = await base('coord', 'DELETE', `sitios?id=eq.${sitio}`);
        console.log(r.datos?.length === 1 ? '  sitio de prueba borrado' : `  QUEDA el sitio de prueba ${sitio}`);
    }
    const quedan = borrarCuentas(aws, creadas);
    console.log(quedan.length ? `  QUEDAN cuentas por borrar: ${quedan.join(', ')} (la única coordinación no se puede borrar hasta que haya otra)` : '  cuentas de prueba borradas');
}
console.log(`\n${bien} bien, ${mal} con fallas, ${omitidos} omitidos`);
process.exit(mal ? 1 : 0);
