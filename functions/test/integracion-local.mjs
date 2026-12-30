// Prueba la función de fotos con sus piezas reales contra la pila local de Amplify y un S3 simulado (SeaweedFS en Docker).
// No es parte de "npm test": necesita Docker y la base recién reiniciada. Desde la raíz del repositorio:
//   aws amplifygen3 local db query "drop schema if exists privado cascade"; aws amplifygen3 local reset --yes
//   aws amplifygen3 local run
//   node functions/test/integracion-local.mjs
// Lo que NO prueba (solo se puede ver en AWS): CORS del bucket y de la URL de la función, cifrado, bloqueo de acceso
// público, permisos de IAM, cuotas y el borrado de cuentas con permisos de administrador reales.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PutObjectCommand, ListObjectsV2Command, HeadObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { crearManejadorLocal, iniciarS3Local, servirFuncion } from './entorno-local.mjs';

const BACKEND = 'http://localhost:3001';
const CLAVE_PUBLICA = 'hpk_v1.local';
const ORIGEN = 'http://localhost:8080';
const aws = (args, input) => execFileSync('aws', ['amplifygen3', 'local', ...args, '--output', 'json'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const sql = consulta => JSON.parse(aws(['db', 'query', consulta]));
const verdadero = v => ['t', 'true', 'True', true].includes(v);
const corrida = randomBytes(3).toString('hex');
const contrasena = randomBytes(12).toString('base64url'); // al azar, solo vive en esta ejecución
const contrasenaCoord = randomBytes(12).toString('base64url'); // otra distinta, para probar que no se confunden las cuentas
const claveDe = n => (n === 'coord' ? contrasenaCoord : contrasena);
const correo = n => `${corrida}-${n}@prueba.local`;

let bien = 0, mal = 0;
async function caso(titulo, f) {
    try { await f(); bien++; console.log(`  ok   ${titulo}`); } catch (e) { mal++; console.log(`  FALLA ${titulo}\n       ${String(e.message).split('\n').slice(0, 5).join('\n       ')}`); }
}
const esperar = (cond, mensaje) => { if (!cond) throw new Error(mensaje); };
const igual = (a, b, mensaje) => esperar(JSON.stringify(a) === JSON.stringify(b), `${mensaje}: esperaba ${JSON.stringify(b)} y fue ${JSON.stringify(a)}`);

// ---------- Cuentas y entorno ----------
const gente = { coord: 'coordinador', ana: 'comite', beto: 'comite', borrable: 'comite', extrano: null };
const sesion = {};
async function entrar(nombre, clave = claveDe(nombre)) {
    const cabeceras = { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' };
    const r = await fetch(`${BACKEND}/auth/sign-in/email`, { method: 'POST', headers: cabeceras, body: JSON.stringify({ email: correo(nombre), password: clave }) });
    if (!r.ok) throw new Error(`No pude iniciar sesión como ${nombre}`);
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const id = (await r.json()).user.id;
    const t = await fetch(`${BACKEND}/auth/token`, { headers: { apikey: CLAVE_PUBLICA, cookie } });
    return { token: (await t.json()).token, id };
}
for (const [nombre, rol] of Object.entries(gente)) {
    aws(['backend', 'user', 'create', '--email', correo(nombre), '--name', nombre, '--email-verified'], claveDe(nombre));
    if (rol) aws(['db', 'query', `select privado.alta_miembro('${correo(nombre)}', '${nombre}', '${rol}')`]);
    sesion[nombre] = await entrar(nombre);
}
const base = quien => createClient(BACKEND, CLAVE_PUBLICA, quien ? { webTokenProvider: () => sesion[quien].token } : {});

const almacenS3 = await iniciarS3Local();
const { s3, bucket } = almacenS3;
const claves = async prefijo => {
    const todas = [];
    let seguir;
    do {
        const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefijo, ContinuationToken: seguir }));
        todas.push(...(r.Contents ?? []).map(o => o.Key));
        seguir = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (seguir);
    return todas;
};
const contar = async prefijo => (await claves(prefijo)).length;
const existe = async clave => { try { await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: clave })); return true; } catch (e) { return false; } };

const manejador = crearManejadorLocal({ s3, bucket });
const funcion = await servirFuncion({ manejador, origen: ORIGEN });
// Todas las llamadas pasan por HTTP, como las hará la página.
async function llamar(ruta, cuerpo = {}, quien = null, { url = funcion.url, cabeceras = {} } = {}) {
    const r = await fetch(`${url}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(quien && { authorization: `Bearer ${sesion[quien].token}` }), ...cabeceras }, body: JSON.stringify(cuerpo) });
    return { estado: r.status, ...(await r.json()) };
}
// Lo que hará el navegador con el formulario firmado.
async function enviar(firma, { bytes = 3000, campos = {}, tipo = 'image/jpeg' } = {}) {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...firma.campos, ...campos })) f.append(k, v);
    f.append('file', new Blob([bytes === 0 ? Buffer.alloc(0) : Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(Math.max(bytes - 4, 0), 7)])], { type: tipo }), 'foto.jpg');
    const r = await fetch(firma.url, { method: 'POST', body: f });
    return r.status;
}
const contenido = async clave => Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: clave }))).Body.transformToByteArray());
const bajar = async url => { const r = await fetch(url); return { estado: r.status, tipo: r.headers.get('content-type'), bytes: r.ok ? (await r.arrayBuffer()).byteLength : 0 }; };
const idSitio = (await base('ana').from('sitios').insert({ nombre: 'Parque de prueba', lat: 29.08, lng: -110.96, fecha: '2026-11-28', comite: 'Comité A', mezquite: 10, torote: 5 }).select('id').single()).data.id;

const cortas = crearManejadorLocal({ s3, bucket, subirSegundos: 1, verSegundos: { reportes: 1 } });
const servidorCorto = await servirFuncion({ manejador: cortas, puerto: 3003, origen: ORIGEN });
const SEGUNDOS_MAS = 7_200_000; // para "los archivos ya tienen más de una hora"
let paginasListadas = 0;
const s3Contador = { send: c => { if (c instanceof ListObjectsV2Command) paginasListadas++; return s3.send(c); } };
const servidorViejo = await servirFuncion({ manejador: crearManejadorLocal({ s3: s3Contador, bucket, ahora: () => Date.now() + SEGUNDOS_MAS }), puerto: 3004, origen: ORIGEN });

let foto, fotoPerfil;
const pedirSubida = (carpeta, quien, sitio) => llamar('/subir', { carpeta, ...(sitio && { sitio }) }, quien);

console.log('\nReportes: subir y ver');
await caso('un visitante sube una foto de reporte con el formulario firmado, y la ruta la decide la base', async () => {
    foto = await pedirSubida('reportes', null, idSitio);
    esperar(foto.estado === 200, JSON.stringify(foto));
    esperar(foto.ruta.startsWith(`${idSitio}/`) && foto.ruta.endsWith('.jpg'), foto.ruta);
    esperar(await enviar(foto) === 204, 'la subida válida no dio 204');
    esperar(await existe(`reportes/${foto.ruta}`), 'el archivo no quedó en S3');
    const falsa = await llamar('/subir', { carpeta: 'reportes', sitio: idSitio, ruta: 'reportes/otra.jpg', Key: 'x' });
    esperar(falsa.estado === 200 && falsa.ruta !== 'reportes/otra.jpg' && falsa.campos.key === `reportes/${falsa.ruta}`, 'tomó una ruta del navegador');
});
await caso('S3 rechaza lo que no cumple el formulario firmado: tamaño, tipo, otra ruta, archivo vacío y sin política', async () => {
    const nueva = async () => pedirSubida('reportes', null, idSitio);
    esperar(await enviar(await nueva(), { bytes: 1_048_576 }) === 204, 'exactamente 1 MB debe pasar');
    esperar(await enviar(await nueva(), { bytes: 1_048_577 }) >= 400, 'más de 1 MB debe rechazarse');
    esperar(await enviar(await nueva(), { bytes: 2_000_000 }) >= 400, '2 MB deben rechazarse');
    esperar(await enviar(await nueva(), { campos: { 'Content-Type': 'image/png' } }) >= 400, 'otro tipo');
    esperar(await enviar(await nueva(), { campos: { 'Content-Type': 'text/html' } }) >= 400, 'html');
    esperar(await enviar(await nueva(), { campos: { key: `reportes/${idSitio}/otra-ruta.jpg` } }) >= 400, 'otra ruta');
    esperar(await enviar(await nueva(), { campos: { key: 'perfiles/alguien/x.jpg' } }) >= 400, 'otra carpeta');
    esperar(await enviar(await nueva(), { bytes: 0 }) >= 400, 'archivo vacío');
    const sinPolitica = await nueva(); delete sinPolitica.campos.Policy;
    esperar(await enviar(sinPolitica) >= 400, 'sin política');
    const alterada = await nueva(); alterada.campos['X-Amz-Signature'] = '0'.repeat(64);
    esperar(await enviar(alterada) >= 400, 'firma alterada');
});
await caso('un enlace para subir vencido se rechaza', async () => {
    const firma = await llamar('/subir', { carpeta: 'reportes', sitio: idSitio }, null, { url: servidorCorto.url });
    esperar(firma.estado === 200, JSON.stringify(firma));
    await new Promise(r => setTimeout(r, 2500));
    esperar(await enviar(firma) >= 400, 'el enlace vencido aceptó la foto');
});
await caso('el envío número 21 por sitio y hora se rechaza; un sitio inexistente o con formato raro también', async () => {
    const otro = (await base('ana').from('sitios').insert({ nombre: 'Sitio del tope', lat: 29.09, lng: -110.97, fecha: '2026-11-28', comite: 'Comité A', mezquite: 5 }).select('id').single()).data.id;
    for (let i = 0; i < 20; i++) esperar((await pedirSubida('reportes', null, otro)).estado === 200, `envío ${i + 1}`);
    const r = await pedirSubida('reportes', null, otro);
    esperar(r.estado === 400 && /muchas fotos/.test(r.mensaje), JSON.stringify(r));
    esperar((await pedirSubida('reportes', null, '00000000-0000-4000-8000-000000000000')).estado === 403, 'sitio inexistente');
    esperar((await llamar('/subir', { carpeta: 'reportes', sitio: "x'; drop table" })).estado === 400, 'sitio con formato raro');
});
await caso('una foto sin revisar no la ve un visitante ni una cuenta sin alta; el comité la ve pasada la espera; al revisarla, todos', async () => {
    await base(null).from('reportes').insert({ sitio_id: idSitio, estado: 'bien', foto_path: foto.ruta });
    const ver = quien => llamar('/ver', { carpeta: 'reportes', rutas: [foto.ruta] }, quien);
    for (const quien of [null, 'extrano', 'ana', 'coord']) igual((await ver(quien)).fotos, {}, `${quien} no debe verla recién subida`);
    sql(`update privado.fotos set creado_en = now() - interval '7 minutes' where ruta = '${foto.ruta}'`);
    for (const quien of [null, 'extrano']) igual((await ver(quien)).fotos, {}, `${quien} no debe verla sin revisar`);
    const url = (await ver('ana')).fotos[foto.ruta];
    esperar(url, 'el comité no la ve pasada la espera');
    const archivo = await bajar(url);
    esperar(archivo.estado === 200 && archivo.tipo === 'image/jpeg' && archivo.bytes === 3000, JSON.stringify(archivo));
    await base('ana').from('reportes').update({ revisado: true }).eq('foto_path', foto.ruta);
    esperar((await ver(null)).fotos[foto.ruta], 'revisada, el visitante no la ve');
    const parametros = new URL((await ver(null)).fotos[foto.ruta]).searchParams;
    esperar(parametros.get('X-Amz-Expires') === '3600', `dura ${parametros.get('X-Amz-Expires')} s, no 3600`);
});
await caso('el mismo formulario sirve dos veces y la segunda subida reemplaza a la primera; mientras dura la espera nadie ve ni publica la foto', async () => {
    const f = await pedirSubida('reportes', null, idSitio);
    esperar(await enviar(f, { bytes: 3000 }) === 204, 'primera subida');
    igual((await contenido(`reportes/${f.ruta}`)).length, 3000, 'tras la primera subida');
    esperar(await enviar(f, { bytes: 4000 }) === 204, 'S3 no aceptó usar el formulario por segunda vez');
    igual((await contenido(`reportes/${f.ruta}`)).length, 4000, 'tras la segunda subida con el mismo formulario');
    console.log('       el mismo formulario se puede usar más de una vez y la segunda subida REEMPLAZA a la primera (por eso la espera)');
    await base(null).from('reportes').insert({ sitio_id: idSitio, estado: 'bien', comentario: 'foto reemplazable', foto_path: f.ruta });
    const reporteId = sql("select id from reportes where comentario = 'foto reemplazable'")[0].id;
    for (const quien of [null, 'extrano', 'ana', 'beto', 'coord']) igual((await llamar('/ver', { carpeta: 'reportes', rutas: [f.ruta] }, quien)).fotos, {}, `${quien} no debe ver la foto durante la espera`);
    for (const quien of ['ana', 'coord']) {
        const r = await base(quien).from('reportes').update({ revisado: true }).eq('id', reporteId).select('id');
        esperar(r.error?.message === 'La foto todavía se está procesando. Intenta en unos minutos.', `${quien} pudo publicar o dio otro error: ${JSON.stringify(r.error)}`);
    }
    igual(sql(`select revisado from reportes where id = '${reporteId}'`)[0].revisado === 'f' || sql(`select revisado from reportes where id = '${reporteId}'`)[0].revisado === 'false', true, 'el reporte debe seguir sin revisar');
    // Descartar siempre se puede.
    const d = await pedirSubida('reportes', null, idSitio); await enviar(d);
    await base(null).from('reportes').insert({ sitio_id: idSitio, estado: 'bien', comentario: 'foto a descartar', foto_path: d.ruta });
    const borrado = await base('ana').from('reportes').delete().eq('comentario', 'foto a descartar').select('id');
    esperar(borrado.data?.length === 1, 'descartar debe poder siempre');
    // Pasada la espera (el formulario ya venció), se ve y se publica.
    sql(`update privado.fotos set creado_en = now() - interval '7 minutes' where ruta = '${f.ruta}'`);
    esperar((await llamar('/ver', { carpeta: 'reportes', rutas: [f.ruta] }, 'ana')).fotos[f.ruta], 'pasada la espera, el comité no la ve');
    const ok = await base('ana').from('reportes').update({ revisado: true }).eq('id', reporteId).select('id');
    esperar(ok.data?.length === 1, `no se pudo publicar: ${JSON.stringify(ok.error)}`);
});
await caso('un enlace para ver vencido, o con la firma alterada, se rechaza', async () => {
    const corto = await llamar('/ver', { carpeta: 'reportes', rutas: [foto.ruta] }, null, { url: servidorCorto.url });
    const url = corto.fotos[foto.ruta];
    esperar((await bajar(url)).estado === 200, 'recién firmado debe abrir');
    await new Promise(r => setTimeout(r, 2500));
    esperar((await bajar(url)).estado >= 400, 'vencido, abrió');
    const normal = (await llamar('/ver', { carpeta: 'reportes', rutas: [foto.ruta] })).fotos[foto.ruta];
    esperar((await bajar(normal.replace(/X-Amz-Signature=[0-9a-f]+/, `X-Amz-Signature=${'0'.repeat(64)}`))).estado >= 400, 'firma alterada abrió');
});

console.log('\nPerfiles: dueño, comité y rutas ajenas');
await caso('un miembro sube su foto de perfil (máximo 200 KB); una cuenta sin alta o un visitante no pueden', async () => {
    fotoPerfil = await pedirSubida('perfiles', 'ana');
    esperar(fotoPerfil.estado === 200 && fotoPerfil.ruta.startsWith(`${sesion.ana.id}/`), JSON.stringify(fotoPerfil));
    esperar(await enviar(fotoPerfil, { bytes: 204_800 }) === 204, 'exactamente 200 KB debe pasar');
    esperar(await enviar(await pedirSubida('perfiles', 'ana'), { bytes: 204_801 }) >= 400, 'más de 200 KB debe rechazarse');
    for (const quien of [null, 'extrano']) {
        const r = await pedirSubida('perfiles', quien);
        esperar([401, 403].includes(r.estado), `${quien}: ${JSON.stringify(r)}`);
    }
});
await caso('las fotos de perfil las ve el comité y su dueña, no un visitante ni una cuenta sin alta', async () => {
    const ver = quien => llamar('/ver', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] }, quien);
    esperar((await ver(null)).estado === 401, 'un visitante necesita sesión');
    igual((await ver('extrano')).fotos, {}, 'cuenta sin alta');
    for (const quien of ['ana', 'beto', 'coord']) {
        const url = (await ver(quien)).fotos[fotoPerfil.ruta];
        esperar(url, `${quien} no la ve`);
        esperar(new URL(url).searchParams.get('X-Amz-Expires') === '600', 'los enlaces de perfil duran 10 minutos');
    }
});
await caso('un miembro no puede borrar la foto de otra persona; coordinación sí', async () => {
    const mia = `perfiles/${fotoPerfil.ruta}`;
    const r = await llamar('/borrar', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] }, 'beto');
    esperar(r.estado === 200 && r.borradas === 0, JSON.stringify(r));
    esperar(await existe(mia), 'beto borró la foto de ana');
    igual((await llamar('/borrar', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] }, 'extrano')).borradas, 0, 'cuenta sin alta');
    esperar((await llamar('/borrar', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] })).estado === 401, 'sin sesión');
    const deBeto = await pedirSubida('perfiles', 'beto'); await enviar(deBeto);
    esperar((await llamar('/borrar', { carpeta: 'perfiles', rutas: [deBeto.ruta] }, 'coord')).borradas === 1, 'coordinación no pudo borrar');
    esperar(!(await existe(`perfiles/${deBeto.ruta}`)), 'el archivo sigue en S3');
});
await caso('al borrar, el archivo desaparece de S3 y el registro queda olvidado; la dueña cambia su foto con normalidad', async () => {
    const nueva = await pedirSubida('perfiles', 'ana'); await enviar(nueva);
    await base('ana').from('miembros').update({ foto_path: nueva.ruta }).eq('usuario_id', sesion.ana.id);
    const r = await llamar('/borrar', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] }, 'ana');
    esperar(r.borradas === 1, JSON.stringify(r));
    esperar(!(await existe(`perfiles/${fotoPerfil.ruta}`)), 'el archivo viejo sigue');
    esperar(await existe(`perfiles/${nueva.ruta}`), 'la nueva no está');
    esperar(verdadero(sql(`select olvidada_en is not null as olvidada from privado.fotos where ruta = '${fotoPerfil.ruta}'`)[0].olvidada), 'el registro no quedó olvidado');
    esperar((await llamar('/ver', { carpeta: 'perfiles', rutas: [fotoPerfil.ruta] }, 'ana')).fotos[fotoPerfil.ruta] === undefined, 'la foto borrada se puede ver');
});

console.log('\nOlvidar sin borrar el archivo, y /limpiar');
let huerfana;
await caso('olvidar una foto desde el navegador no devuelve el lugar: el tope por hora sigue contando', async () => {
    const rpc = base('ana');
    let autorizadas = 0, ultimo;
    for (let i = 0; i < 12; i++) {
        const r = await pedirSubida('perfiles', 'ana');
        if (r.estado !== 200) { ultimo = r; break; }
        autorizadas++;
        await enviar(r, { bytes: 1000 });
        huerfana = r.ruta;
        await rpc.rpc('olvidar_fotos', { carpeta: 'perfiles', rutas: [r.ruta] }); // el abuso: olvidar sin borrar el archivo
    }
    esperar(ultimo && ultimo.estado === 400 && /última hora/.test(ultimo.mensaje), `nunca se detuvo: ${JSON.stringify(ultimo)}`);
    const total = Number(sql(`select count(*)::int as n from privado.fotos where ruta like '${sesion.ana.id}/%'`)[0].n);
    esperar(total <= 6, `la persona llegó a ${total} autorizaciones en la hora`);
    esperar(await existe(`perfiles/${huerfana}`), 'el archivo olvidado debe seguir en S3 (ese es el problema que /limpiar resuelve)');
});
await caso('/limpiar rechaza a quien no es coordinación y no borra nada', async () => {
    const antes = await contar('perfiles/');
    for (const quien of ['ana', 'extrano']) {
        const r = await llamar('/limpiar', {}, quien, { url: servidorViejo.url });
        esperar(r.estado === 403, `${quien}: ${JSON.stringify(r)}`);
    }
    esperar((await llamar('/limpiar', {}, null, { url: servidorViejo.url })).estado === 401, 'sin sesión');
    esperar(await contar('perfiles/') === antes, 'se borró algo');
});
await caso('/limpiar no toca archivos de menos de una hora, aunque no tengan registro', async () => {
    const r = await llamar('/limpiar', {}, 'coord');
    esperar(r.estado === 200 && r.borradas === 0, JSON.stringify(r));
    esperar(await existe(`perfiles/${huerfana}`), 'borró un archivo reciente');
});
await caso('coordinación limpia los archivos olvidados con más de una hora y deja los vigentes', async () => {
    const registradas = new Set(sql("select ruta from privado.fotos where olvidada_en is null").map(f => f.ruta));
    const hay = [...await claves('reportes/'), ...await claves('perfiles/')];
    const vigentes = hay.filter(k => registradas.has(k.split('/').slice(1).join('/')));
    esperar(vigentes.length > 0, 'no hay fotos vigentes para comprobar');
    const r = await llamar('/limpiar', {}, 'coord', { url: servidorViejo.url });
    esperar(r.estado === 200 && r.borradas >= 1 && r.fallidas === 0, JSON.stringify(r));
    esperar(!(await existe(`perfiles/${huerfana}`)), 'el archivo olvidado sigue');
    for (const k of vigentes) esperar(await existe(k), `se borró una foto vigente: ${k}`);
    igual((await claves('')).sort(), vigentes.sort(), 'solo deben quedar los archivos con registro vigente');
});

const subirMuchas = async (carpeta, cuantas) => {
    const uuid = () => crypto.randomUUID();
    const duenos = Array.from({ length: 5 }, () => (carpeta === 'reportes' ? uuid() : `cuenta${randomBytes(6).toString('hex')}`));
    let hechas = 0;
    await Promise.all(Array.from({ length: 40 }, async () => {
        while (hechas < cuantas) {
            hechas++;
            await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `${carpeta}/${duenos[hechas % 5]}/${uuid()}.jpg`, Body: Buffer.from([0xff, 0xd8]), ContentType: 'image/jpeg' }));
        }
    }));
};
await caso('con más de 1000 archivos, si la base falla a la mitad, no se borra nada', async () => {
    await subirMuchas('reportes', 2500);
    const antes = await contar('reportes/');
    esperar(antes >= 2500, `solo hay ${antes}`);
    let preguntas = 0;
    const abrir = (await import('../src/base.mjs')).crearAbridorDeBase({ url: BACKEND, clave: CLAVE_PUBLICA });
    const quebrada = crearManejadorLocal({ s3, bucket, ahora: () => Date.now() + SEGUNDOS_MAS, abrirBase: token => {
        const real = abrir(token);
        return { ...real, rpc: (nombre, args) => (nombre === 'fotos_sin_registro' && args.rutas.length && ++preguntas === 2) ? { data: null, error: { code: 'XX000', message: 'falla simulada' } } : real.rpc(nombre, args) };
    } });
    const servidor = await servirFuncion({ manejador: quebrada, puerto: 3005, origen: ORIGEN });
    const r = await llamar('/limpiar', {}, 'coord', { url: servidor.url });
    await servidor.parar();
    esperar(r.estado >= 400, `debió fallar: ${JSON.stringify(r)}`);
    esperar(preguntas === 2, `preguntó ${preguntas} veces`);
    igual(await contar('reportes/'), antes, 'no debe borrarse nada');
});
await caso('con más de 1000 archivos, S3 los entrega por páginas y todos se revisan y se borran', async () => {
    await subirMuchas('perfiles', 30);
    const registradas = new Set(sql("select ruta from privado.fotos where olvidada_en is null").map(f => f.ruta));
    const antes = [...await claves('reportes/'), ...await claves('perfiles/')];
    const vigentes = antes.filter(k => registradas.has(k.split('/').slice(1).join('/')));
    esperar(antes.length >= 2530 && vigentes.length > 0, `hay ${antes.length} archivos y ${vigentes.length} vigentes`);
    paginasListadas = 0;
    const r = await llamar('/limpiar', {}, 'coord', { url: servidorViejo.url });
    esperar(r.estado === 200 && r.fallidas === 0 && r.parcial === false, JSON.stringify(r));
    igual(r.borradas, antes.length - vigentes.length, 'borradas');
    esperar(paginasListadas >= 3, `solo pidió ${paginasListadas} páginas a S3`);
    igual([...await claves('reportes/'), ...await claves('perfiles/')].sort(), vigentes.sort(), 'solo deben quedar los archivos con registro vigente');
    console.log(`       (${r.revisados} archivos revisados en ${paginasListadas} páginas; se borraron ${r.borradas} y quedaron ${vigentes.length})`);
});

console.log('\nBorrar la cuenta propia');
const existeCuenta = nombre => Number(sql(`select count(*)::int as n from auth."user" where email = '${correo(nombre)}'`)[0].n) === 1;
const borrarCuenta = (quien, clave, cuerpo = {}) => llamar('/borrar-cuenta', { clave, ...cuerpo }, quien);
await caso('una contraseña incorrecta no borra la cuenta, y la sesión de la comprobación no queda abierta', async () => {
    const r = await borrarCuenta('borrable', 'no-es-la-contraseña');
    esperar(r.estado === 400 && /no es correcta/.test(r.mensaje), JSON.stringify(r));
    esperar(existeCuenta('borrable'), 'la cuenta desapareció');
    esperar((await borrarCuenta(null, contrasena)).estado === 401, 'sin sesión');
    esperar((await borrarCuenta('borrable', '')).estado === 400, 'contraseña vacía');
});
await caso('la identidad sale del token: con la contraseña de otra persona, o diciendo que es otra, no se borra a nadie', async () => {
    const r = await borrarCuenta('ana', contrasenaCoord, { usuarioId: sesion.coord.id, correo: correo('coord'), id: sesion.coord.id });
    esperar(r.estado === 400 && /no es correcta/.test(r.mensaje), JSON.stringify(r));
    esperar(existeCuenta('ana') && existeCuenta('coord'), 'desapareció una cuenta');
});
await caso('la última persona en coordinación no puede borrar su cuenta, aunque escriba bien su contraseña', async () => {
    const r = await borrarCuenta('coord', contrasenaCoord);
    esperar(r.estado === 409 && /al menos un coordinador/.test(r.mensaje), JSON.stringify(r));
    esperar(existeCuenta('coord'), 'la cuenta desapareció');
});
await caso('después de 5 intentos en 15 minutos se rechaza, aunque la contraseña sea buena', async () => {
    for (let i = 0; i < 4; i++) esperar((await borrarCuenta('beto', `mal-${i}`)).estado === 400, `intento ${i + 1}`);
    esperar((await borrarCuenta('beto', 'mal-4')).estado === 400, 'quinto intento');
    const r = await borrarCuenta('beto', contrasena);
    esperar(r.estado === 400 && /Demasiados intentos/.test(r.mensaje), JSON.stringify(r));
    esperar(existeCuenta('beto'), 'la cuenta desapareció');
});
await caso('con la contraseña correcta se borra la cuenta, el perfil y la foto; los sitios se quedan sin autor', async () => {
    const mia = await pedirSubida('perfiles', 'borrable'); await enviar(mia);
    await base('borrable').from('miembros').update({ foto_path: mia.ruta }).eq('usuario_id', sesion.borrable.id);
    await base('borrable').from('sitios').insert({ nombre: 'Sitio de quien se va', lat: 29.1, lng: -110.9, fecha: '2026-11-28', comite: 'Comité A', mezquite: 3 });
    const r = await borrarCuenta('borrable', contrasena);
    esperar(r.estado === 200 && r.ok === true && r.fotos === 'borradas', JSON.stringify(r));
    esperar(!existeCuenta('borrable'), 'la cuenta sigue');
    igual(sql(`select count(*)::int as n from public.miembros where usuario_id = '${sesion.borrable.id}'`)[0].n, '0', 'el perfil sigue');
    igual(sql("select count(*)::int as n from public.sitios where nombre = 'Sitio de quien se va' and creado_por is null")[0].n, '1', 'el sitio debe quedar sin autor');
    esperar(!(await existe(`perfiles/${mia.ruta}`)), 'la foto sigue en S3');
    esperar((await fetch(`${BACKEND}/auth/sign-in/email`, { method: 'POST', headers: { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' }, body: JSON.stringify({ email: correo('borrable'), password: contrasena }) })).status === 401, 'todavía puede iniciar sesión');
    // El JWT vale hasta que vence (15 minutos), pero la base ya no reconoce a la cuenta como miembro.
    const despues = await pedirSubida('perfiles', 'borrable');
    esperar([401, 403].includes(despues.estado), `con el token de una cuenta borrada: ${JSON.stringify(despues)}`);
});
await caso('la comprobación de contraseña cierra la sesión que abre', async () => {
    const { crearVerificadorDeClave } = await import('../src/cuentas.mjs');
    let cookie = '';
    const espia = async (url, opciones) => { const r = await fetch(url, opciones); if (String(url).endsWith('/sign-in/email')) cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; '); return r; };
    const r = await crearVerificadorDeClave({ url: BACKEND, clave: CLAVE_PUBLICA, fetch: espia })({ correo: correo('ana'), contrasena, idEsperado: sesion.ana.id });
    igual(r, 'ok', 'resultado');
    const abierta = await (await fetch(`${BACKEND}/auth/get-session`, { headers: { apikey: CLAVE_PUBLICA, cookie } })).json();
    esperar(!abierta?.user, `la sesión de la comprobación sigue abierta: ${JSON.stringify(abierta)?.slice(0, 80)}`);
    igual(await crearVerificadorDeClave({ url: BACKEND, clave: CLAVE_PUBLICA })({ correo: correo('ana'), contrasena, idEsperado: sesion.coord.id }), 'incorrecta', 'otra cuenta');
});

console.log('\nSesión vencida y CORS');
await caso('con un token que el backend rechaza, la función responde 401 con el aviso para volver a entrar', async () => {
    const t = sesion.ana.token;
    sesion.rechazada = { token: `${t.slice(0, t.lastIndexOf('.') + 1)}${'x'.repeat(40)}`, id: sesion.ana.id };
    for (const ruta of ['/subir', '/borrar-cuenta', '/borrar', '/limpiar', '/ver']) {
        const r = await llamar(ruta, { carpeta: 'perfiles', rutas: [`${sesion.ana.id}/${crypto.randomUUID()}.jpg`], clave: 'x' }, 'rechazada');
        esperar(r.estado === 401 && /Tu sesión terminó/.test(r.mensaje), `${ruta}: ${JSON.stringify(r)}`);
    }
    // Sin token, /subir de perfiles no es "sesión terminada": es una persona que no entró.
    esperar((await llamar('/subir', { carpeta: 'perfiles' })).estado === 403, 'visitante en perfiles');
});
await caso('CORS: solo contesta al origen exacto de la página, y la respuesta no se guarda en caché', async () => {
    const preguntar = origen => fetch(`${funcion.url}/subir`, { method: 'OPTIONS', headers: { origin: origen, 'access-control-request-method': 'POST' } });
    const buena = await preguntar(ORIGEN);
    esperar(buena.status === 204 && buena.headers.get('access-control-allow-origin') === ORIGEN, 'el origen exacto debe pasar');
    for (const ajeno of ['http://localhost:8081', 'https://otra.example.test', 'http://localhost:8080.otra.test']) {
        const r = await preguntar(ajeno);
        esperar(r.status === 403 && !r.headers.get('access-control-allow-origin'), `${ajeno} no debe pasar`);
    }
    const r = await fetch(`${funcion.url}/ver`, { method: 'POST', headers: { origin: ORIGEN, 'content-type': 'application/json' }, body: JSON.stringify({ carpeta: 'reportes', rutas: [foto.ruta] }) });
    esperar(r.headers.get('cache-control') === 'no-store' && r.headers.get('x-content-type-options') === 'nosniff', 'cabeceras de la respuesta');
    esperar((await fetch(`${funcion.url}/subir`, { method: 'GET' })).status === 405, 'GET debe dar 405');
});
await caso('informativo: ¿el backend local ya limita los intentos de contraseña por sí mismo?', async () => {
    const estados = [];
    for (let i = 0; i < 15; i++) estados.push((await fetch(`${BACKEND}/auth/sign-in/email`, { method: 'POST', headers: { apikey: CLAVE_PUBLICA, 'content-type': 'application/json' }, body: JSON.stringify({ email: correo('ana'), password: `mal-${i}-xxxxxxxxxx` }) })).status);
    console.log(`       15 intentos seguidos desde una misma dirección: ${[...new Set(estados)].join(', ')} (${estados.includes(429) ? 'sí limita' : 'no limita en local'})`);
});

await funcion.parar(); await servidorCorto.parar(); await servidorViejo.parar();
almacenS3.parar();
console.log(`\n${bien} bien, ${mal} con fallas`);
process.exit(mal ? 1 : 0);
