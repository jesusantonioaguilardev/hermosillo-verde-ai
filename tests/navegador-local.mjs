// Recorre la página compilada (dist/, con su CSP) en un navegador contra la pila local de Amplify.
// No es parte de "npm test": necesita Docker, un navegador de Playwright y la base recién reiniciada. Pasos, desde la raíz:
//   aws amplifygen3 local db query "drop schema if exists privado cascade"; aws amplifygen3 local reset --yes
//   (en amplify.jsonc, solo en tu copia y sin subirlo: "trustedOrigins": ["http://localhost:8080"] dentro de backend.auth)
//   aws amplifygen3 local run
//   AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local FOTOS_URL=http://localhost:3002 node herramientas/construir.mjs
//   (cd dist && python3 -m http.server 8080 --bind 127.0.0.1) &
//   PLAYWRIGHT_DIR=/ruta/donde/instalaste/playwright node tests/navegador-local.mjs
// Playwright se instala fuera del repositorio (npm install playwright && npx playwright install chromium).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';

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
for (const [nombre, rol] of [['coord', 'coordinador'], ['ana', 'comite'], ['demo', null]]) {
    aws(['backend', 'user', 'create', '--email', correo(nombre), '--name', nombre, '--email-verified'], clave);
    if (rol) aws(['db', 'query', `select privado.alta_miembro('${correo(nombre)}', '${nombre}', '${rol}')`]);
}
const browser = await chromium.launch();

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
    esperar(!/Borrar mi cuenta\b(?! desde)/.test(t.replace('Borrar tu cuenta desde la página todavía no está disponible.', '')), 'ofrece borrar la cuenta');
    esperar(/Borrar tu cuenta desde la página todavía no está disponible/.test(t), 'falta el aviso de que no está disponible');
    esperar(!/foto/i.test(t), 'ofrece fotos');
    esperar(await ana.locator('input[type=file]').count() === 0, 'hay un selector de archivos');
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
await paso('el enlace con ?reportar= abre el chat y no pregunta por fotos', async () => {
    await vecino.goto(`${PAGINA}?reportar=${sitio}`);
    await vecino.waitForSelector('#chat:not(.hidden)');
    await vecino.click('#chat button:has-text("Algunos están secos")');
    await vecino.waitForSelector('text=¿Quieres agregar algo más?');
    const chat = await vecino.locator('#chat').innerText();
    esperar(!/foto|archivo|imagen/i.test(chat), `el chat habla de fotos: ${chat}`);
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
    esperar(await vecino.locator('.reporte img').count() === 0, 'hay imágenes en los reportes');
});
await paso('un miembro no puede borrar sitios: el botón no aparece', async () => {
    esperar(!(await texto(ana)).includes('Borrar'), 'ofrece borrar');
});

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
const csp = problemas.filter(p => /Content Security Policy|securitypolicyviolation|Refused to/i.test(p));
console.log(`\nErrores de consola, de página o de CSP en todo el recorrido: ${problemas.length} (de CSP: ${csp.length})`);
problemas.slice(0, 15).forEach(p => console.log(`  - ${p}`));
console.log(`\n${bien} bien, ${mal} con fallas`);
process.exit(mal || problemas.length ? 1 : 0);
