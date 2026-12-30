import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { construir, politica, PUBLICOS } from '../herramientas/construir.mjs';

const raiz = new URL('..', import.meta.url).pathname;
const leer = ruta => readFileSync(path.join(raiz, ruta), 'utf8');
const PAGINAS = ['index.html', 'metodologia.html', 'privacidad.html'];
const META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/;
const ENTORNO = {
    AMPLIFY_BACKEND_URL: 'https://abc123.backend.example-amplify.test',
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'hpk_v1.clave-publica-de-prueba',
    FOTOS_URL: 'https://fotos123.lambda-url.us-east-2.on.aws/',
    FOTOS_BUCKET_URL: 'https://hv-fotos.s3.us-east-2.amazonaws.com/'
};

function compilar(env = ENTORNO) {
    const salida = mkdtempSync(path.join(tmpdir(), 'hv-dist-'));
    try { construir({ env, raiz, salida }); return { salida, leer: r => readFileSync(path.join(salida, r), 'utf8') }; } catch (e) { rmSync(salida, { recursive: true, force: true }); throw e; }
}
function archivos(carpeta) {
    return readdirSync(carpeta, { withFileTypes: true }).flatMap(d => d.isDirectory() ? archivos(path.join(carpeta, d.name)) : [path.join(carpeta, d.name)]);
}

// Los archivos del repositorio (y Vercel, que los sirve tal cual) llevan la política sin backend.
test('las páginas llevan la misma política de seguridad que vercel.json', () => {
    const politicaVercel = JSON.parse(leer('vercel.json')).headers[0].headers
        .find(h => h.key === 'Content-Security-Policy').value
        .replace("; frame-ancestors 'none'", '');
    assert.equal(politicaVercel, politica());
    for (const pagina of PAGINAS) {
        const html = leer(pagina);
        const meta = html.match(META);
        assert.equal(meta?.[1], politica(), pagina);
        assert.ok(meta.index < html.indexOf('<script'), `${pagina}: la política va antes del primer script`);
    }
});

test('la compilación pone en cada página la política con las direcciones exactas del ambiente', () => {
    const { salida, leer: dist } = compilar();
    try {
        const esperada = politica({ backend: 'https://abc123.backend.example-amplify.test', funcion: 'https://fotos123.lambda-url.us-east-2.on.aws', bucket: 'https://hv-fotos.s3.us-east-2.amazonaws.com' });
        for (const pagina of PAGINAS) {
            const html = dist(pagina);
            const meta = html.match(META);
            assert.equal(meta[1], esperada, pagina);
            assert.ok(meta.index < html.indexOf('<script'), `${pagina}: la política va antes del primer script`);
            assert.ok(html.indexOf('name="referrer"') > 0, `${pagina}: conserva la política de referencia`);
            assert.ok(html.includes('js/redirigir.js'), `${pagina}: conserva el bloqueo de marcos`);
        }
        assert.ok(!/\*|unsafe-|http:/.test(esperada), 'sin comodines, sin unsafe-* y sin http');
        assert.match(esperada, /connect-src 'self' https:\/\/abc123\.backend\.example-amplify\.test https:\/\/fotos123\.lambda-url\.us-east-2\.on\.aws https:\/\/hv-fotos\.s3\.us-east-2\.amazonaws\.com https:\/\/api\.openweathermap\.org;/);
        assert.match(esperada, /img-src 'self' data: blob: https:\/\/tile\.openstreetmap\.org https:\/\/hv-fotos\.s3\.us-east-2\.amazonaws\.com;/);
    } finally { rmSync(salida, { recursive: true, force: true }); }
});

test('dist/ lleva solo los archivos públicos y la configuración del ambiente', () => {
    const { salida, leer: dist } = compilar();
    try {
        assert.deepEqual(readdirSync(salida).sort(), [...PUBLICOS].sort());
        for (const privado of ['migrations', 'tests', 'supabase', '.kiro', 'amplify.jsonc', 'amplify.local.json', '.secrets', 'herramientas', 'promocion']) {
            assert.ok(!existsSync(path.join(salida, privado)), privado);
        }
        const etiqueta = dist('index.html').match(/<script src="js\/config\.js[^>]*>/)[0];
        assert.match(etiqueta, /data-backend="https:\/\/abc123\.backend\.example-amplify\.test"/);
        assert.match(etiqueta, /data-clave="hpk_v1\.clave-publica-de-prueba"/);
        assert.match(etiqueta, /data-fotos="https:\/\/fotos123\.lambda-url\.us-east-2\.on\.aws"/);
        const config = dist('js/config.js');
        assert.ok(!config.includes('abc123'), 'las direcciones no van en un archivo aparte de la CSP');
        assert.match(config, /OPENWEATHER_API_KEY/);
        assert.ok(!archivos(salida).some(f => /\.(js|html)$/.test(f) && /supabase\.co|SUPABASE_/.test(readFileSync(f, 'utf8'))), 'nada apunta ya a Supabase');
        assert.ok(statSync(path.join(salida, 'vendor/amplify-backend-1.0.0/amplify-backend.js')).size > 100000);
        assert.ok(!/\beval\(|new Function/.test(readFileSync(path.join(salida, 'vendor/amplify-backend-1.0.0/amplify-backend.js'), 'utf8')), 'el SDK no usa eval');
    } finally { rmSync(salida, { recursive: true, force: true }); }
});

test('compilar falla con un mensaje claro si falta una variable o la dirección no es segura', () => {
    for (const nombre of Object.keys(ENTORNO)) {
        assert.throws(() => compilar({ ...ENTORNO, [nombre]: '' }), new RegExp(`Falta .*${nombre}`));
    }
    assert.throws(() => compilar({ ...ENTORNO, AMPLIFY_BACKEND_URL: 'http://backend.example-amplify.test' }), /debe empezar con https/);
    assert.throws(() => compilar({ ...ENTORNO, FOTOS_URL: 'ftp://fotos.test' }), /debe empezar con https/);
    assert.throws(() => compilar({ ...ENTORNO, FOTOS_BUCKET_URL: 'http://bucket.s3.amazonaws.com' }), /debe empezar con https/);
    assert.throws(() => compilar({ ...ENTORNO, FOTOS_URL: 'no es una dirección' }), /no es una dirección válida/);
    assert.throws(() => compilar({ ...ENTORNO, AMPLIFY_BACKEND_URL: 'https://usuario:clave@backend.test' }), /usuario ni contraseña/);
    assert.throws(() => compilar({ ...ENTORNO, AMPLIFY_BACKEND_PUBLISHABLE_KEY: "x'; alert(1); '" }), /caracteres/);
});

test('en la propia computadora se acepta http://localhost, y solo ahí', () => {
    const { salida, leer: dist } = compilar({ AMPLIFY_BACKEND_URL: 'http://localhost:3001', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'hpk_v1.local', FOTOS_URL: 'http://127.0.0.1:3002', FOTOS_BUCKET_URL: 'http://localhost:8333' });
    try { assert.match(dist('index.html').match(META)[1], /connect-src 'self' http:\/\/localhost:3001 http:\/\/127\.0\.0\.1:3002 http:\/\/localhost:8333 https:\/\/api/); } finally { rmSync(salida, { recursive: true, force: true }); }
    assert.throws(() => compilar({ ...ENTORNO, AMPLIFY_BACKEND_URL: 'http://localhost.evil.test:3001' }), /debe empezar con https/);
});

test('cada página pide sus archivos con la huella del contenido, para no mezclar copias guardadas de dos publicaciones', () => {
    const { salida, leer: dist } = compilar();
    try {
        for (const pagina of PAGINAS) {
            const rutas = [...dist(pagina).matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="((?:js|css|data|vendor)\/[^"]+)"/g)].map(m => m[1]);
            assert.ok(rutas.length >= 2, pagina);
            for (const ruta of rutas) {
                assert.match(ruta, /\.(js|css)\?v=[0-9a-f]{10}$/, `${pagina}: ${ruta}`);
                assert.ok(existsSync(path.join(salida, ruta.split('?')[0])), ruta);
            }
        }
    } finally { rmSync(salida, { recursive: true, force: true }); }
});

test('la dirección de Vercel manda a la de AWS y conserva la ruta', () => {
    const { redirects } = JSON.parse(leer('vercel.json'));
    assert.deepEqual(redirects, [
        { source: '/', destination: 'https://hermosilloverde.neurovectorlab.com/', permanent: false },
        { source: '/(.*)', destination: 'https://hermosilloverde.neurovectorlab.com/$1', permanent: false }
    ]);
});

test('cada página lleva su icono y la imagen del enlace compartido, y se publican', () => {
    const { salida, leer: dist } = compilar();
    try {
        for (const pagina of PAGINAS) {
            const html = dist(pagina);
            for (const icono of ['img/icono.png', 'img/icono-apple.png']) assert.ok(html.includes(`href="${icono}"`), `${pagina}: ${icono}`);
            assert.match(html, /property="og:image" content="https:\/\/hermosilloverde\.neurovectorlab\.com\/img\/enlace\.png"/, pagina);
        }
        for (const imagen of ['icono.png', 'icono-apple.png', 'enlace.png']) assert.ok(existsSync(path.join(salida, 'img', imagen)), imagen);
    } finally { rmSync(salida, { recursive: true, force: true }); }
});
