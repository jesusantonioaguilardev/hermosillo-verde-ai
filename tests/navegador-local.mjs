// Recorre la página compilada (dist/, con su CSP) en un navegador contra la pila local de Amplify.
// No es parte de "npm test": necesita Docker, un navegador de Playwright y la base recién reiniciada. Pasos, desde la raíz:
//   aws amplifygen3 local db query "drop schema if exists privado cascade"; aws amplifygen3 local reset --yes
//   (en amplify.jsonc, solo en tu copia y sin subirlo: "trustedOrigins": ["http://localhost:8080"] dentro de backend.auth)
//   aws amplifygen3 local run
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local FOTOS_URL=http://localhost:3002 FOTOS_BUCKET_URL=http://localhost:8333 node herramientas/construir.mjs
//   (cd dist && python3 -m http.server 8080 --bind 127.0.0.1) &
//   PLAYWRIGHT_DIR=/ruta/donde/instalaste/playwright node tests/navegador-local.mjs
// Playwright se instala fuera del repositorio (npm install playwright && npx playwright install chromium).
// El script levanta solo el S3 simulado (SeaweedFS en Docker, puerto 8333) y la función de fotos (puerto 3002), con la base local.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, crearManejadorLocal, iniciarS3Local, servirFuncion } from '../functions/test/entorno-local.mjs';

const { chromium } = createRequire(`${process.env.PLAYWRIGHT_DIR ?? '/tmp/pw'}/`)('playwright');
const PAGINA = 'http://localhost:8080/';
const BACKEND = 'http://localhost:3001';
const CORREO = 'http://localhost:8026';
const CAPTURAS = process.env.CAPTURAS ?? '/tmp/capturas';
const aws = (args, input) => execFileSync('aws', ['amplifygen3', 'local', ...args, '--output', 'json'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const corrida = randomBytes(3).toString('hex');
const clave = randomBytes(12).toString('base64url'); // al azar, solo vive en esta ejecución
const claveNueva = `${randomBytes(9).toString('base64url')}-Nueva1`;
const correo = n => `${corrida}-${n}@prueba.local`;

let bien = 0, mal = 0;
const problemas = []; // errores de consola, de página y de la CSP, de todos los contextos
async function paso(titulo, f) {
    try { await f(); bien++; console.log(`  ok   ${titulo}`); } catch (e) { mal++; console.log(`  FALLA ${titulo}\n       ${String(e.message).split('\n').slice(0, 6).join('\n       ')}`); }
}
const esperar = (cond, mensaje) => { if (!cond) throw new Error(mensaje); };
const igual = (a, b, mensaje) => esperar(JSON.stringify(a) === JSON.stringify(b), `${mensaje}: esperaba ${JSON.stringify(b)} y fue ${JSON.stringify(a)}`);

function vigilar(page, nombre, { toleraBackendCaido = false } = {}) {
    const anotar = tipo => texto => problemas.push(`[${nombre}] ${tipo}: ${texto}`.slice(0, 300));
    page.on('console', m => {
        if (m.type() !== 'error' && m.type() !== 'warning') return;
        // Con el backend apagado, el navegador anota cada petición fallida: es lo esperado en esa prueba.
        if (toleraBackendCaido && /Failed to load resource|net::ERR|ERR_CONNECTION/.test(m.text())) return;
        // Cada rechazo esperado (contraseña mala, conteo repetido, token ya usado) deja una línea 4xx del propio navegador.
        if (/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) return;
        anotar('consola')(m.text());
    });
    page.on('pageerror', e => anotar('error de página')(e.message));
    // Los mosaicos del mapa se cancelan solos al cambiar de pantalla: no es una falla.
    page.on('requestfailed', r => { if (!toleraBackendCaido && r.failure()?.errorText !== 'net::ERR_ABORTED') anotar('petición fallida')(`${r.url()} ${r.failure()?.errorText}`); });
    return page.addInitScript(() => {
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
}
const violaciones = page => page.evaluate(() => window.__csp ?? []);

async function nuevaPagina(browser, nombre, ancho = 1366, alto = 768, opciones) {
    const contexto = await browser.newContext({ viewport: { width: ancho, height: alto }, locale: 'es-MX', timezoneId: 'America/Hermosillo' });
    const page = await contexto.newPage();
    await vigilar(page, nombre, opciones);
    return page;
}
const texto = page => page.locator('.sidebar').innerText();
async function entrarComo(page, nombre, contrasena = clave) {
    await page.click('#btn-cuenta');
    await page.fill('input[name=correo]', correo(nombre));
    await page.fill('input[name=clave]', contrasena);
    await page.click('button[type=submit]');
}
async function capturar(page, nombre) { fs.mkdirSync(CAPTURAS, { recursive: true }); await page.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); }

// ---------- Preparación ----------
for (const [nombre, rol] of [['coord', 'coordinador'], ['ana', 'comite'], ['demo', null], ['adios', 'comite']]) {
    aws(['backend', 'user', 'create', '--email', correo(nombre), '--name', nombre, '--email-verified'], clave);
    if (rol) aws(['db', 'query', `select privado.alta_miembro('${correo(nombre)}', '${nombre}', '${rol}')`]);
}
const almacenS3 = await iniciarS3Local();
// "ahora" va 2 horas adelante solo para que /limpiar vea como viejos los archivos de la prueba.
const funcion = await servirFuncion({ manejador: crearManejadorLocal({ s3: almacenS3.s3, bucket: almacenS3.bucket, ahora: () => Date.now() + 7_200_000 }), origen: 'http://localhost:8080' });
const sql = consulta => JSON.parse(aws(['db', 'query', consulta]));
const claves = async prefijo => (await almacenS3.s3.send(new ListObjectsV2Command({ Bucket: almacenS3.bucket, Prefix: prefijo }))).Contents?.map(o => o.Key) ?? [];
const objeto = async clave => Buffer.from(await (await almacenS3.s3.send(new GetObjectCommand({ Bucket: almacenS3.bucket, Key: clave }))).Body.transformToByteArray());
const browser = await chromium.launch();

// Una foto JPEG con la ubicación guardada en sus metadatos (EXIF/GPS: 29°4'30" N, 110°57'0" W).
function conGps(jpeg) {
    const racional = (n, d) => { const b = Buffer.alloc(8); b.writeUInt32BE(n, 0); b.writeUInt32BE(d, 4); return b; };
    const tiff = Buffer.alloc(128);
    tiff.write('MM'); tiff.writeUInt16BE(0x2a, 2); tiff.writeUInt32BE(8, 4);
    tiff.writeUInt16BE(1, 8); tiff.writeUInt16BE(0x8825, 10); tiff.writeUInt16BE(4, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt32BE(26, 18);
    tiff.writeUInt16BE(4, 26);
    const entrada = (i, etiqueta, tipo, cuenta) => { const o = 28 + i * 12; tiff.writeUInt16BE(etiqueta, o); tiff.writeUInt16BE(tipo, o + 2); tiff.writeUInt32BE(cuenta, o + 4); return o + 8; };
    tiff.write('N', entrada(0, 1, 2, 2));
    tiff.writeUInt32BE(80, entrada(1, 2, 5, 3));
    tiff.write('W', entrada(2, 3, 2, 2));
    tiff.writeUInt32BE(104, entrada(3, 4, 5, 3));
    Buffer.concat([racional(29, 1), racional(4, 1), racional(30, 1)]).copy(tiff, 80);
    Buffer.concat([racional(110, 1), racional(57, 1), racional(0, 1)]).copy(tiff, 104);
    const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
    const longitud = Buffer.alloc(2); longitud.writeUInt16BE(exif.length + 2);
    return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), longitud, exif, jpeg.subarray(2)]);
}
const rastroDeUbicacion = buf => buf.includes(Buffer.from('Exif')) || buf.includes(Buffer.concat([Buffer.from([0, 0, 0, 29, 0, 0, 0, 1])])) || buf.includes(Buffer.from([0, 0, 0, 110, 0, 0, 0, 1, 0, 0, 0, 57]));
async function fotoDePrueba(page) {
    const bytes = await page.evaluate(async () => {
        const lienzo = document.createElement('canvas'); lienzo.width = 1600; lienzo.height = 1200;
        const c = lienzo.getContext('2d');
        for (let i = 0; i < 400; i++) { c.fillStyle = `hsl(${i * 7 % 360} 60% 50%)`; c.fillRect((i * 37) % 1600, (i * 53) % 1200, 120, 90); }
        const blob = await new Promise(r => lienzo.toBlob(r, 'image/jpeg', 0.95));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    return conGps(Buffer.from(bytes));
}

async function enlaceDelCorreo(para) {
    for (let i = 0; i < 20; i++) {
        const lista = await (await fetch(`${CORREO}/api/v1/messages`)).json();
        const mensaje = lista.messages.find(m => m.To.some(t => t.Address === para));
        if (mensaje) {
            const detalle = await (await fetch(`${CORREO}/api/v1/message/${mensaje.ID}`)).json();
            const enlace = (detalle.Text.match(/https?:\/\/\S+/g) ?? []).find(u => u.includes('token') || u.includes('reset'));
            return { asunto: mensaje.Subject, enlace, texto: detalle.Text };
        }
        await new Promise(r => setTimeout(r, 500));
    }
    throw new Error(`No llegó ningún correo para ${para}`);
}

let sitio;
console.log('\nVisitante, 1366 px');
const visita = await nuevaPagina(browser, 'visitante');
await paso('la página carga con su CSP, el mapa y la lista de sitios, sin errores en la consola', async () => {
    await visita.goto(PAGINA);
    await visita.waitForSelector('.leaflet-container');
    await visita.waitForSelector('#tab-sitios', { state: 'attached' });
    await visita.waitForFunction(() => document.getElementById('btn-cuenta') && !document.getElementById('btn-cuenta').classList.contains('hidden'));
    await visita.click('#pestana-sitios');
    await visita.waitForSelector('text=Todavía no hay jornadas registradas.');
    esperar(!(await texto(visita)).includes('Reportar un sitio'), 'ofrece reportar sin sitios');
    esperar((await violaciones(visita)).length === 0, `CSP: ${await violaciones(visita)}`);
    esperar((await visita.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]').content)).includes(BACKEND), 'la CSP no trae el backend');
    await capturar(visita, 'escritorio-lista');
});
await paso('el mapa de colonias y su buscador funcionan', async () => {
    await visita.click('#pestana-colonias');
    await visita.fill('#buscar-colonia', 'Las Minitas');
    await visita.waitForSelector('#resultados-colonia button, #resultados-colonia li, #resultados-colonia [role=option]', { timeout: 5000 });
});
await paso('el acceso no ofrece Google y sí "Olvidé mi contraseña"', async () => {
    await visita.click('#btn-cuenta');
    const t = await texto(visita);
    esperar(!/google/i.test(t), 'aparece Google');
    esperar(t.includes('Olvidé mi contraseña'), 'falta Olvidé mi contraseña');
    await capturar(visita, 'escritorio-acceso');
});
await paso('una contraseña incorrecta da el mismo aviso, exista o no la cuenta', async () => {
    for (const correoPrueba of [correo('ana'), `nadie-${corrida}@prueba.local`]) {
        await visita.fill('input[name=correo]', correoPrueba);
        await visita.fill('input[name=clave]', 'incorrecta-123');
        await visita.click('button[type=submit]');
        await visita.waitForSelector('text=El correo o la contraseña no coinciden.');
    }
});

console.log('\nRecuperar la contraseña (el correo llega a Mailpit)');
await paso('pedir el enlace responde igual exista o no la cuenta', async () => {
    for (const correoPrueba of [correo('ana'), `nadie-${corrida}@prueba.local`]) {
        await visita.click('text=Olvidé mi contraseña');
        await visita.fill('input[name=correo]', correoPrueba);
        await visita.click('button[type=submit]');
        await visita.waitForSelector('text=Si ese correo tiene cuenta');
        await visita.click('text=Volver');
    }
});
let sesionAna;
await paso('el enlace del correo abre la pantalla de contraseña nueva y quita el token de la dirección', async () => {
    const { asunto, enlace, texto: cuerpo } = await enlaceDelCorreo(correo('ana'));
    console.log(`       asunto del correo: "${asunto}"`);
    esperar(enlace?.startsWith(BACKEND), `enlace inesperado: ${enlace}`);
    await visita.goto(enlace);
    await visita.waitForSelector('text=Elige tu contraseña');
    esperar(!/token=/.test(visita.url()), `el token sigue en la dirección: ${visita.url()}`);
    esperar(!/token=/.test(await visita.evaluate(() => window.location.href)), 'el token sigue en location');
    esperar(cuerpo.length > 0, 'correo vacío');
    esperar((await violaciones(visita)).length === 0, `CSP: ${await violaciones(visita)}`);
});
await paso('rechaza una contraseña corta o que no coincide, y acepta una de 10 o más', async () => {
    await visita.fill('input[name=clave]', 'corta');
    await visita.fill('input[name=repetir]', 'corta');
    await visita.evaluate(() => { document.querySelector('input[name=clave]').removeAttribute('minlength'); });
    await visita.click('button[type=submit]');
    await visita.waitForSelector('text=muy corta');
    await visita.fill('input[name=clave]', claveNueva);
    await visita.fill('input[name=repetir]', `${claveNueva}x`);
    await visita.click('button[type=submit]');
    await visita.waitForSelector('text=no coinciden');
    await visita.fill('input[name=repetir]', claveNueva);
    await visita.click('button[type=submit]');
    await visita.waitForSelector('text=Contraseña guardada');
});
await paso('un enlace ya usado lo rechaza el propio backend, en su página (en inglés), sin entrar a la nuestra', async () => {
    const { enlace } = await enlaceDelCorreo(correo('ana'));
    await visita.goto(enlace);
    await visita.waitForSelector('text=INVALID_TOKEN', { timeout: 8000 });
    esperar(visita.url().startsWith(`${BACKEND}/auth/callback/error`), `terminó en: ${visita.url()}`);
});

console.log('\nMiembro: perfil, sitio, conteo');
const ana = await nuevaPagina(browser, 'ana');
await ana.goto(PAGINA);
await ana.waitForSelector('#btn-cuenta:not(.hidden)');
await paso('entra con la contraseña nueva y llega a completar su perfil', async () => {
    await entrarComo(ana, 'ana', claveNueva);
    await ana.waitForSelector('text=Completa tu perfil para empezar.');
    const t = await texto(ana);
    esperar(t.includes('Borrar mi cuenta'), 'falta Borrar mi cuenta');
    esperar(t.includes('Agregar foto'), 'falta Agregar foto');
    esperar(!t.includes('no está disponible'), 'dice que algo no está disponible');
});
await paso('la contraseña anterior ya no sirve', async () => {
    const otra = await nuevaPagina(browser, 'ana-vieja');
    await otra.goto(PAGINA);
    await otra.waitForSelector('#btn-cuenta:not(.hidden)');
    await entrarComo(otra, 'ana', clave);
    await otra.waitForSelector('text=El correo o la contraseña no coinciden.');
    await otra.context().close();
});
await paso('guarda su perfil', async () => {
    await ana.fill('input[name=comite]', 'Comité Norte');
    await ana.click('button:has-text("Guardar cambios")');
    await ana.waitForSelector('text=Cambios guardados.');
    await ana.waitForSelector('text=Equipo');
    esperar((await texto(ana)).includes('Coordinación'), 'no lista al equipo');
});
await paso('registra una jornada tocando el mapa', async () => {
    await ana.click('#pestana-sitios');
    await ana.click('button:has-text("Registrar jornada")');
    await ana.mouse.click(900, 400);
    await ana.waitForSelector('text=Ubicación:');
    await ana.fill('input[name=nombre]', 'Parque de prueba');
    await ana.fill('input[name=mezquite]', '10');
    await ana.fill('input[name=torote]', '5');
    await ana.click('button:has-text("Guardar sitio")');
    await ana.waitForSelector('text=Jornada registrada.');
    sitio = new URL(await ana.evaluate(() => document.querySelector('button.btn.primario') && location.href)).origin;
    sitio = await ana.evaluate(() => window.Panel.sitios[0].id);
});
await paso('guarda un conteo, y uno de la misma fecha da el aviso de fecha repetida', async () => {
    await ana.fill('input[name=vivos]', '12');
    await ana.click('button:has-text("Guardar conteo")');
    await ana.waitForSelector('text=Conteo guardado.');
    await ana.fill('input[name=vivos]', '11');
    await ana.click('button:has-text("Guardar conteo")');
    await ana.waitForSelector('text=Ya hay un conteo de este sitio en esa fecha.');
});
await paso('la base rechaza más árboles vivos que plantados, con su mensaje', async () => {
    await ana.fill('input[name=vivos]', '99');
    await ana.evaluate(() => { const i = document.querySelector('input[name=vivos]'); i.removeAttribute('max'); i.form.fecha.removeAttribute('min'); i.form.fecha.value = '2026-12-01'; });
    await ana.click('button:has-text("Guardar conteo")');
    await ana.waitForSelector('text=No puede haber más árboles vivos');
});

console.log('\nVisitante reporta, sin foto');
const vecino = await nuevaPagina(browser, 'vecino', 375, 812);
await paso('el enlace con ?reportar= abre el chat, y se puede seguir sin foto', async () => {
    await vecino.goto(`${PAGINA}?reportar=${sitio}`);
    await vecino.waitForSelector('#chat:not(.hidden)');
    await vecino.click('#chat button:has-text("Algunos están secos")');
    await vecino.waitForSelector('text=¿Puedes mandar una foto del sitio?');
    await vecino.click('#chat button:has-text("Sin foto")');
    await vecino.waitForSelector('text=¿Quieres agregar algo más?');
    await vecino.fill('#chat input[type=text]', 'Dos mezquites se ven secos');
    await vecino.click('#chat button:has-text("Continuar")');
    await vecino.click('#chat button:has-text("Enviar reporte")');
    await vecino.waitForSelector('text=Gracias. Tu reporte ya le llegó al comité.');
    await capturar(vecino, 'movil-chat');
});
await paso('el reporte no se ve hasta que el comité lo publica', async () => {
    await vecino.goto(PAGINA);
    await vecino.click('#pestana-sitios');
    await vecino.click('.sitio-item');
    await vecino.waitForSelector('text=Todavía no hay reportes publicados.');
    await ana.reload();
    await ana.waitForSelector('#btn-cuenta:not(.hidden)');
    await ana.click('#pestana-sitios');
    await ana.waitForSelector('text=1 reporte por revisar');
    await ana.click('.sitio-item');
    await ana.waitForSelector('text=Dos mezquites se ven secos');
    await ana.click('button:has-text("Publicar")');
    await ana.waitForSelector('text=Reporte publicado.');
    await vecino.reload();
    await vecino.click('#pestana-sitios');
    await vecino.click('.sitio-item');
    await vecino.waitForSelector('text=Dos mezquites se ven secos');
    esperar(await vecino.locator('.reporte img').count() === 0, 'hay imágenes en un reporte sin foto');
});
await paso('un miembro no puede borrar sitios: el botón no aparece', async () => {
    esperar(!(await texto(ana)).includes('Borrar'), 'ofrece borrar');
});

console.log('\nFotos');
const vecinoFoto = await nuevaPagina(browser, 'vecino-foto', 375, 812);
const reportarConFoto = async (comentario, { conGpsOriginal = true } = {}) => {
    await vecinoFoto.goto(`${PAGINA}?reportar=${sitio}`);
    await vecinoFoto.waitForSelector('#chat:not(.hidden)');
    await vecinoFoto.click('#chat button:has-text("Se ven bien")');
    await vecinoFoto.waitForSelector('text=¿Puedes mandar una foto del sitio?');
    const original = await fotoDePrueba(vecinoFoto);
    esperar(!conGpsOriginal || rastroDeUbicacion(original), 'la foto de prueba debe traer GPS');
    await vecinoFoto.setInputFiles('#chat input[type=file]', { name: 'foto.jpg', mimeType: 'image/jpeg', buffer: original });
    await vecinoFoto.waitForSelector('#chat .globo.yo img');
    await vecinoFoto.waitForSelector('text=¿Quieres agregar algo más?');
    await vecinoFoto.fill('#chat input[type=text]', comentario);
    await vecinoFoto.click('#chat button:has-text("Continuar")');
    await vecinoFoto.click('#chat button:has-text("Enviar reporte")');
    await vecinoFoto.waitForSelector('text=Gracias. Tu reporte ya le llegó al comité.');
    return { original, ruta: sql(`select foto_path from reportes where comentario = '${comentario}'`)[0].foto_path };
};
await paso('una foto con GPS se reduce, se sube con el formulario firmado y en S3 ya no queda la ubicación', async () => {
    const { original, ruta } = await reportarConFoto('Foto con ubicación');
    const guardada = await objeto(`reportes/${ruta}`);
    esperar(guardada[0] === 0xff && guardada[1] === 0xd8, 'no es un JPEG');
    esperar(guardada.length > 1000 && guardada.length <= 1_048_576, `tamaño ${guardada.length}`);
    esperar(rastroDeUbicacion(original) && !rastroDeUbicacion(guardada), 'S3 guardó rastros de la ubicación');
    await capturar(vecinoFoto, 'movil-foto-enviada');
});
await paso('reducirFoto quita la ubicación sin subir nada, y rechaza lo que no es una imagen', async () => {
    const original = await fotoDePrueba(ana);
    const reducida = await ana.evaluate(async bytes => {
        const foto = await window.Panel.reducirFoto(new File([new Uint8Array(bytes)], 'x.jpg', { type: 'image/jpeg' }));
        return { tipo: foto.type, bytes: Array.from(new Uint8Array(await foto.arrayBuffer())) };
    }, Array.from(original));
    esperar(reducida.tipo === 'image/jpeg' && !rastroDeUbicacion(Buffer.from(reducida.bytes)), 'quedó la ubicación');
    const fallo = await ana.evaluate(async () => window.Panel.reducirFoto(new File(['no soy una imagen'], 'x.txt', { type: 'text/plain' })).then(() => 'abrió', () => 'rechazó'));
    esperar(fallo === 'rechazó', 'aceptó un archivo que no es imagen');
});
await paso('el comité no ve ni publica la foto durante la espera; pasada la espera la ve y, al publicarla, la ve cualquiera', async () => {
    const abrirSitio = async () => {
        await ana.reload();
        await ana.waitForSelector('#btn-cuenta:not(.hidden)');
        await ana.click('#pestana-sitios');
        await ana.click('.sitio-item');
        return ana.locator('.reporte:has-text("Foto con ubicación")');
    };
    let reporte = await abrirSitio();
    await reporte.locator('text=La foto estará lista unos minutos después del envío.').waitFor({ timeout: 10000 });
    esperar(await reporte.locator('img').count() === 0, 'el comité vio la foto durante la espera');
    let alerta = null;
    ana.once('dialog', d => { alerta = d.message(); d.accept(); });
    await reporte.locator('button:has-text("Publicar")').click();
    for (let i = 0; i < 40 && !alerta; i++) await new Promise(r => setTimeout(r, 250));
    esperar(alerta === 'La foto todavía se está procesando. Intenta en unos minutos.', `alerta: ${alerta}`);
    await vecino.goto(PAGINA);
    await vecino.click('#pestana-sitios');
    await vecino.click('.sitio-item');
    esperar(await vecino.locator('.reporte:has-text("Foto con ubicación")').count() === 0, 'un visitante vio un reporte sin publicar');
    sql("update privado.fotos set creado_en = now() - interval '7 minutes'"); // pasaron los 6 minutos
    reporte = await abrirSitio();
    await reporte.locator('img').waitFor({ timeout: 10000 });
    await ana.waitForFunction(() => [...document.querySelectorAll('.reporte img')].some(i => i.complete && i.naturalWidth > 0));
    await reporte.locator('button:has-text("Publicar")').click();
    await ana.waitForSelector('text=Reporte publicado.');
    await vecino.goto(PAGINA);
    await vecino.click('#pestana-sitios');
    await vecino.click('.sitio-item');
    await vecino.locator('.reporte:has-text("Foto con ubicación") img').waitFor({ timeout: 10000 });
    esperar(await vecino.evaluate(() => [...document.querySelectorAll('.reporte img')].some(i => i.complete && i.naturalWidth > 0)), 'la foto no se pudo abrir');
    await capturar(vecino, 'movil-reporte-con-foto');
});
await paso('descartar un reporte con foto borra el archivo de S3', async () => {
    const { ruta } = await reportarConFoto('Para descartar', { conGpsOriginal: false });
    esperar(await almacenS3.s3.send(new GetObjectCommand({ Bucket: almacenS3.bucket, Key: `reportes/${ruta}` })).then(() => true, () => false), 'no se subió');
    await ana.reload();
    await ana.waitForSelector('#btn-cuenta:not(.hidden)');
    await ana.click('#pestana-sitios');
    await ana.click('.sitio-item');
    ana.once('dialog', d => d.accept());
    await ana.locator('.reporte:has-text("Para descartar") button:has-text("Descartar")').click();
    await ana.waitForSelector('text=Reporte descartado.');
    esperar(!(await claves('reportes/')).includes(`reportes/${ruta}`), 'el archivo sigue en S3');
});
const anaId = sql("select usuario_id from miembros where nombre = 'ana'")[0].usuario_id;
await paso('foto de perfil: agregar, cambiar y quitar; los archivos viejos se borran', async () => {
    await ana.click('#btn-cuenta');
    await ana.waitForSelector('text=Equipo');
    const jpeg = await fotoDePrueba(ana);
    const elegir = () => ana.setInputFiles('.perfil-foto input[type=file]', { name: 'yo.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await elegir();
    await ana.waitForSelector('text=Foto actualizada.');
    await ana.waitForSelector('.perfil-foto .avatar img');
    const primera = await claves(`perfiles/${anaId}/`);
    igual(primera.length, 1, 'archivos tras agregar');
    const guardada = await objeto(primera[0]);
    esperar(guardada.length <= 204_800 && !rastroDeUbicacion(guardada), 'la foto de perfil pasa de 200 KB o trae ubicación');
    await elegir();
    // El mensaje "Foto actualizada." ya estaba en pantalla: se espera a que el archivo cambie.
    let segunda = primera;
    for (let i = 0; i < 40 && segunda[0] === primera[0]; i++) { await new Promise(r => setTimeout(r, 250)); segunda = await claves(`perfiles/${anaId}/`); }
    await ana.waitForSelector('.perfil-foto .avatar img');
    esperar(segunda.length === 1 && segunda[0] !== primera[0], `tras cambiar: antes ${primera}, después ${segunda}`);
    await ana.click('button:has-text("Quitar foto")');
    await ana.waitForSelector('text=Foto eliminada.');
    igual((await claves(`perfiles/${anaId}/`)).length, 0, 'archivos tras quitar');
    esperar(await ana.locator('.perfil-foto .avatar img').count() === 0, 'sigue la imagen');
    await capturar(ana, 'escritorio-perfil');
});
await paso('limpieza: coordinación borra los archivos sin registro y las fotos sin uso', async () => {
    const huerfano = `reportes/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg`;
    await almacenS3.s3.send(new PutObjectCommand({ Bucket: almacenS3.bucket, Key: huerfano, Body: Buffer.from([0xff, 0xd8]), ContentType: 'image/jpeg' }));
    const firma = await (await fetch(`${funcion.url}/subir`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ carpeta: 'reportes', sitio }) })).json();
    const formulario = new FormData();
    Object.entries(firma.campos).forEach(([k, v]) => formulario.append(k, v));
    formulario.append('file', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }), 'x.jpg');
    esperar((await fetch(firma.url, { method: 'POST', body: formulario })).status === 204, 'no se subió la foto sin uso');
    sql(`update privado.fotos set creado_en = now() - interval '2 hours' where ruta = '${firma.ruta}'`);
    const jefa = await nuevaPagina(browser, 'coord-limpieza');
    await jefa.goto(PAGINA);
    await jefa.waitForSelector('#btn-cuenta:not(.hidden)');
    await entrarComo(jefa, 'coord');
    await jefa.waitForSelector('text=Mi perfil');
    await jefa.waitForSelector('text=Limpieza');
    await jefa.click('button:has-text("Buscar y borrar fotos sin uso")');
    await jefa.waitForSelector('text=/Se borraron [0-9]+ fotos sin uso/');
    const quedan = await claves('reportes/');
    esperar(!quedan.includes(huerfano) && !quedan.includes(`reportes/${firma.ruta}`), 'quedaron archivos sin uso');
    await jefa.context().close();
});
await paso('borrar mi cuenta desde la página: contraseña incorrecta no borra; la correcta borra cuenta, perfil y foto', async () => {
    const adios = await nuevaPagina(browser, 'adios');
    await adios.goto(PAGINA);
    await adios.waitForSelector('#btn-cuenta:not(.hidden)');
    await entrarComo(adios, 'adios');
    await adios.waitForSelector('text=Completa tu perfil para empezar.');
    await adios.setInputFiles('.perfil-foto input[type=file]', { name: 'yo.jpg', mimeType: 'image/jpeg', buffer: await fotoDePrueba(adios) });
    await adios.waitForSelector('text=Foto actualizada.');
    const id = sql(`select usuario_id from miembros where nombre = 'adios'`)[0].usuario_id;
    igual((await claves(`perfiles/${id}/`)).length, 1, 'foto subida');
    await adios.click('button:has-text("Borrar mi cuenta")');
    await adios.fill('input[name=clave]', 'esta-no-es');
    await adios.click('button[type=submit]');
    await adios.waitForSelector('text=La contraseña no es correcta.');
    esperar(sql(`select count(*)::int as n from auth."user" where id = '${id}'`)[0].n === '1', 'la cuenta desapareció con una contraseña incorrecta');
    await adios.fill('input[name=clave]', clave);
    await adios.click('button[type=submit]');
    await adios.waitForSelector('text=Tu cuenta y tu perfil se borraron.');
    esperar((await adios.locator('#btn-cuenta').innerText()) === 'Iniciar sesión', 'sigue con sesión');
    igual(sql(`select count(*)::int as n from auth."user" where id = '${id}'`)[0].n, '0', 'la cuenta sigue');
    igual(sql(`select count(*)::int as n from public.miembros where usuario_id = '${id}'`)[0].n, '0', 'el perfil sigue');
    igual((await claves(`perfiles/${id}/`)).length, 0, 'la foto sigue en S3');
    await adios.context().close();
});

console.log('\nSesión terminada');
const rechazoDelBackend = { status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'invalid_credential', details: null, hint: null, message: 'bearer token not accepted' }) };
for (const [titulo, patron, abrir] of [
    ['el backend rechaza el token al abrir el perfil', '**/rest/**', page => page.click('#btn-cuenta')],
    ['la función de fotos rechaza el token al ver un reporte con foto', `${funcion.url}/**`, async page => { await page.click('#pestana-sitios'); await page.click('.sitio-item'); }]
]) {
    await paso(`sesión terminada: ${titulo}`, async () => {
        const p = await nuevaPagina(browser, 'sesion-terminada');
        await p.goto(PAGINA);
        await p.waitForSelector('#btn-cuenta:not(.hidden)');
        await entrarComo(p, 'ana', claveNueva);
        await p.waitForSelector('#btn-cuenta:has-text("Mi perfil")');
        await p.route(patron, ruta => ruta.fulfill(rechazoDelBackend));
        await abrir(p);
        await p.waitForSelector('text=Tu sesión terminó. Vuelve a entrar.', { timeout: 10000 });
        await p.waitForSelector('input[name=correo]');
        esperar((await p.locator('#btn-cuenta').innerText()) === 'Iniciar sesión', 'sigue como si tuviera sesión');
        esperar(!/conexión/i.test(await texto(p)), 'mostró un mensaje de conexión');
        await capturar(p, `sesion-terminada-${patron.startsWith('**') ? 'backend' : 'funcion'}`);
        await p.unroute(patron);
        await p.fill('#tab-cuenta input[name=correo]', correo('ana'));
        await p.fill('#tab-cuenta input[name=clave]', claveNueva);
        await p.click('#tab-cuenta button[type=submit]');
        await p.waitForSelector('#btn-cuenta:has-text("Mi perfil")');
        await p.context().close();
    });
}

console.log('\nCoordinación');
const coord = await nuevaPagina(browser, 'coord');
await coord.goto(PAGINA);
await coord.waitForSelector('#btn-cuenta:not(.hidden)');
await paso('ve la bitácora y puede borrar el sitio', async () => {
    await entrarComo(coord, 'coord');
    await coord.waitForSelector('text=Mi perfil');
    await coord.click('button:has-text("Ver bitácora de cambios")');
    await coord.waitForSelector('text=Registró Parque de prueba');
    await coord.click('text=← Mi perfil');
    await coord.click('#pestana-sitios');
    await coord.click('.sitio-item');
    coord.on('dialog', d => d.accept());
    await coord.click('button:has-text("Borrar")');
    await coord.waitForSelector('text=Sitio borrado.');
    esperar((await claves(`reportes/${sitio}/`)).length === 0, 'al borrar el sitio quedaron archivos de sus reportes en S3');
});
await paso('coordinación cambia el rol de otra persona', async () => {
    await coord.click('#btn-cuenta');
    await coord.waitForSelector('text=Equipo');
    const rol = coord.locator('select[aria-label*="Rol de ana"]');
    await rol.selectOption('coordinador');
    await coord.waitForSelector('text=ahora tiene el rol Coordinación');
    await coord.locator('select[aria-label*="Rol de ana"]').selectOption('comite');
    await coord.waitForSelector('text=ahora tiene el rol Comité');
});
await paso('descargar mis datos funciona', async () => {
    const [descarga] = await Promise.all([coord.waitForEvent('download'), coord.click('button:has-text("Descargar mis datos")')]);
    esperar(descarga.suggestedFilename() === 'mis_datos_hermosillo_verde.json', descarga.suggestedFilename());
});
await paso('cerrar sesión vuelve a la lista como visitante', async () => {
    await coord.click('button:has-text("Cerrar sesión")');
    await coord.waitForSelector('text=Sitios de plantación');
    esperar((await coord.locator('#btn-cuenta').innerText()) === 'Iniciar sesión', 'el botón no cambió');
});
await paso('una cuenta sin alta ve el aviso de alta pendiente', async () => {
    const demo = await nuevaPagina(browser, 'demo');
    await demo.goto(PAGINA);
    await demo.waitForSelector('#btn-cuenta:not(.hidden)');
    await entrarComo(demo, 'demo');
    await demo.waitForSelector('text=todavía no está dada de alta en el comité');
    await demo.context().close();
});

console.log('\nMóvil, 375 px');
const movil = await nuevaPagina(browser, 'movil', 375, 812);
await paso('las pantallas principales caben en 375 px sin desbordar', async () => {
    await movil.goto(PAGINA);
    await movil.waitForSelector('#btn-cuenta:not(.hidden)');
    for (const [nombre, abrir] of [['lista', async () => movil.click('#pestana-sitios')], ['acceso', async () => movil.click('#btn-cuenta')],
        ['olvide', async () => movil.click('text=Olvidé mi contraseña')]]) {
        await abrir();
        await movil.waitForTimeout(300);
        const ancho = await movil.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
        esperar(ancho.doc <= ancho.ventana, `${nombre}: desborda (${ancho.doc} > ${ancho.ventana})`);
        await capturar(movil, `movil-${nombre}`);
    }
});
await paso('en 1366 px tampoco hay desborde horizontal', async () => {
    await visita.goto(PAGINA);
    await visita.waitForSelector('#btn-cuenta:not(.hidden)');
    esperar(await visita.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'desborda');
});

console.log('\nSin backend (apagado)');
aws(['stop']);
const sinBackend = await nuevaPagina(browser, 'sin-backend', 1366, 768, { toleraBackendCaido: true });
await paso('el mapa de colonias sigue funcionando y la lista avisa con claridad', async () => {
    await sinBackend.goto(PAGINA);
    await sinBackend.waitForSelector('.leaflet-container');
    await sinBackend.waitForSelector('#btn-cuenta:not(.hidden)', { timeout: 20000 });
    await sinBackend.fill('#buscar-colonia', 'Las Minitas');
    await sinBackend.waitForSelector('#resultados-colonia button, #resultados-colonia li, #resultados-colonia [role=option]', { timeout: 5000 });
    await sinBackend.click('#pestana-sitios');
    await sinBackend.waitForSelector('text=El mapa de colonias sigue funcionando', { timeout: 20000 });
    await capturar(sinBackend, 'sin-backend');
});
await paso('entrar sin backend da un aviso de conexión, no un error técnico', async () => {
    await sinBackend.click('#btn-cuenta');
    await sinBackend.fill('input[name=correo]', correo('ana'));
    await sinBackend.fill('input[name=clave]', claveNueva);
    await sinBackend.click('button[type=submit]');
    await sinBackend.waitForSelector('text=/No hay conexión con el servidor|No se pudo entrar/', { timeout: 20000 });
});
aws(['run']);
await paso('al volver el backend, "Reintentar" carga los sitios', async () => {
    await sinBackend.click('text=Cancelar');
    await sinBackend.click('#pestana-sitios');
    await sinBackend.click('button:has-text("Reintentar")');
    await sinBackend.waitForSelector('text=Todavía no hay jornadas registradas.', { timeout: 20000 });
});

await browser.close();
await funcion.parar();
almacenS3.parar();
const csp = problemas.filter(p => /Content Security Policy|securitypolicyviolation|Refused to/i.test(p));
console.log(`\nErrores de consola, de página o de CSP en todo el recorrido: ${problemas.length} (de CSP: ${csp.length})`);
problemas.slice(0, 15).forEach(p => console.log(`  - ${p}`));
console.log(`\n${bien} bien, ${mal} con fallas`);
process.exit(mal || problemas.length ? 1 : 0);
