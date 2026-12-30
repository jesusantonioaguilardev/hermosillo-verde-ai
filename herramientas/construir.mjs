// Compila la página para un ambiente de AWS Amplify: copia a dist/ solo los archivos públicos, escribe ahí
// las direcciones del backend y pone en cada HTML la política de contenido (CSP) con las direcciones exactas.
// Solo usa Node, sin dependencias. Amplify lo llama desde amplify.jsonc (deploy.build).
//
// Variables (todas públicas, ninguna es un secreto):
//   AMPLIFY_BACKEND_URL              dirección del backend del ambiente (la pone Amplify)
//   AMPLIFY_BACKEND_PUBLISHABLE_KEY  clave publicable del backend (la pone Amplify)
//   FOTOS_URL                        dirección de la función de fotos (aws amplifygen3 var set FOTOS_URL ...)
//   FOTOS_BUCKET_URL                 dirección del bucket de fotos (la da template.yaml en Outputs.BucketUrl)
//
// En una computadora: AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
//   FOTOS_URL=http://localhost:3002 FOTOS_BUCKET_URL=http://localhost:8333 node herramientas/construir.mjs
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLICOS = ['index.html', 'metodologia.html', 'privacidad.html', 'css', 'js', 'data', 'vendor', 'img'];
const PAGINAS = ['index.html', 'metodologia.html', 'privacidad.html'];
const VARIABLES = ['AMPLIFY_BACKEND_URL', 'AMPLIFY_BACKEND_PUBLISHABLE_KEY', 'FOTOS_URL', 'FOTOS_BUCKET_URL'];
const LOCALES = ['localhost', '127.0.0.1'];

// Sin backend es la política que llevan los archivos del repositorio y vercel.json (sin frame-ancestors: en <meta> no vale).
export function politica({ backend, funcion, bucket } = {}) {
    const unicas = lista => [...new Set(lista.filter(Boolean))];
    return [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        `img-src ${unicas(["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', bucket]).join(' ')}`,
        `connect-src ${unicas(["'self'", backend, funcion, bucket, 'https://api.openweathermap.org']).join(' ')}`,
        "form-action 'self'",
        "base-uri 'none'"
    ].join('; ');
}

// Devuelve el origen exacto (sin ruta) o lanza un error claro. http:// solo se acepta en la propia computadora.
function origen(nombre, valor) {
    let url;
    try {
        url = new URL(valor);
    } catch (e) {
        throw new Error(`${nombre} no es una dirección válida: "${valor}"`);
    }
    const local = LOCALES.includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
        throw new Error(`${nombre} debe empezar con https:// (solo localhost puede usar http://): "${valor}"`);
    }
    if (url.username || url.password) throw new Error(`${nombre} no debe llevar usuario ni contraseña`);
    return { origen: url.origin, completa: valor.replace(/\/+$/, '') };
}

export function leerConfiguracion(env) {
    const faltan = VARIABLES.filter(nombre => !env[nombre] || !env[nombre].trim());
    if (faltan.length) {
        throw new Error(`Falta ${faltan.join(', ')}. Amplify pone las dos primeras cuando existe el backend del ambiente; FOTOS_URL y FOTOS_BUCKET_URL salen de template.yaml (Outputs) y se guardan con "aws amplifygen3 var set <NOMBRE> <dirección> --env <ambiente>".`);
    }
    const clave = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(clave)) throw new Error('AMPLIFY_BACKEND_PUBLISHABLE_KEY tiene caracteres que no esperaba.');
    const backend = origen('AMPLIFY_BACKEND_URL', env.AMPLIFY_BACKEND_URL.trim());
    const funcion = origen('FOTOS_URL', env.FOTOS_URL.trim());
    const bucket = origen('FOTOS_BUCKET_URL', env.FOTOS_BUCKET_URL.trim());
    return { backend, funcion, bucket, clave };
}

// Pone las direcciones del ambiente en la etiqueta de js/config.js: van en el mismo documento que la CSP, así nunca se mezclan dos publicaciones.
const ETIQUETA_CONFIG = '<script src="js/config.js"></script>';
const escapar = texto => texto.replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`);
function escribirDirecciones(html, { backend, clave, fotos }) {
    if (html.split(ETIQUETA_CONFIG).length !== 2) throw new Error(`index.html debe tener una sola vez: ${ETIQUETA_CONFIG}`);
    return html.replace(ETIQUETA_CONFIG, () => `<script src="js/config.js" data-backend="${escapar(backend)}" data-clave="${escapar(clave)}" data-fotos="${escapar(fotos)}"></script>`);
}

// Agrega ?v=<huella del contenido> a los .js y .css propios: una página nueva nunca usa una copia guardada de un archivo viejo.
function versionar(html, salida) {
    return html.replace(/(<(?:script|link)\b[^>]*?\b(?:src|href)=")((?:js|css|data|vendor)\/[^"?]+\.(?:js|css))(")/g, (todo, antes, ruta, despues) => {
        const huella = createHash('sha256').update(fs.readFileSync(path.join(salida, ruta))).digest('hex').slice(0, 10);
        return `${antes}${ruta}?v=${huella}${despues}`;
    });
}

const META_CSP = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/g;

export function construir({ env = process.env, raiz, salida } = {}) {
    raiz ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    salida ??= path.join(raiz, 'dist');
    const { backend, funcion, bucket, clave } = leerConfiguracion(env);

    fs.rmSync(salida, { recursive: true, force: true });
    fs.mkdirSync(salida, { recursive: true });
    for (const nombre of PUBLICOS) fs.cpSync(path.join(raiz, nombre), path.join(salida, nombre), { recursive: true });

    const meta = `<meta http-equiv="Content-Security-Policy" content="${politica({ backend: backend.origen, funcion: funcion.origen, bucket: bucket?.origen })}">`;
    for (const pagina of PAGINAS) {
        const ruta = path.join(salida, pagina);
        const html = fs.readFileSync(ruta, 'utf8');
        if ((html.match(META_CSP) || []).length !== 1) throw new Error(`${pagina} debe tener una sola política de contenido en <meta>.`);
        let final = html.replace(META_CSP, () => meta);
        if (pagina === 'index.html') final = escribirDirecciones(final, { backend: backend.completa, clave, fotos: funcion.completa });
        fs.writeFileSync(ruta, versionar(final, salida));
    }
    return { salida, backend: backend.origen };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const { salida, backend } = construir();
        console.log(`Listo: ${salida} (backend ${backend})`);
    } catch (e) {
        console.error(`No se pudo compilar: ${e.message}`);
        process.exit(1);
    }
}
