import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = ruta => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');

// AWS Amplify no envía cabeceras propias: la política del HTML debe ser la misma que la de vercel.json.
test('las páginas llevan la misma política de seguridad que vercel.json', () => {
    const politica = JSON.parse(leer('vercel.json')).headers[0].headers
        .find(h => h.key === 'Content-Security-Policy').value
        .replace("; frame-ancestors 'none'", '');
    for (const pagina of ['index.html', 'metodologia.html', 'privacidad.html']) {
        const html = leer(pagina);
        const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
        assert.equal(meta?.[1], politica, pagina);
        assert.ok(meta.index < html.indexOf('<script'), `${pagina}: la política va antes del primer script`);
    }
});
