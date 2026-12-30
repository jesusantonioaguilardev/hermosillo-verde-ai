import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SUBIR_SEGUNDOS } from '../src/reglas.mjs';

// El formulario firmado se puede usar varias veces con la misma ruta mientras no venza. La base no deja ver ni publicar
// una foto de reporte hasta pasada una espera; si el formulario durara lo mismo o más, alguien podría reemplazar la
// imagen después de que el comité la aceptó. La espera está escrita en las migraciones: aquí se lee de ahí.
const carpeta = new URL('../../migrations/', import.meta.url);
const migraciones = fs.readdirSync(carpeta).filter(f => f.endsWith('.sql')).sort();

function esperasDeFotos() {
    const esperas = [];
    for (const archivo of migraciones) {
        const sql = fs.readFileSync(new URL(archivo, carpeta), 'utf8');
        for (const m of sql.matchAll(/f\.creado_en\s*(?:<=|>)\s*now\(\)\s*-\s*interval\s*'(\d+)\s*minutes'/g)) esperas.push({ archivo, minutos: Number(m[1]) });
    }
    return esperas;
}

test('el formulario de subida vence antes de que una foto de reporte pueda verse o publicarse', () => {
    const esperas = esperasDeFotos();
    assert.ok(esperas.length >= 2, `debe haber una espera en fotos_visibles y otra en el trigger; hay ${esperas.length}`);
    for (const { archivo, minutos } of esperas) {
        assert.ok(SUBIR_SEGUNDOS < minutos * 60, `SUBIR_SEGUNDOS (${SUBIR_SEGUNDOS} s) debe ser menor que la espera de ${minutos} minutos de ${archivo}`);
    }
});

test('la espera deja un margen para relojes y tiempos de la función, y todas las esperas coinciden', () => {
    const minutos = new Set(esperasDeFotos().map(e => e.minutos));
    assert.equal(minutos.size, 1, `las esperas deben ser iguales: ${[...minutos]}`);
    const [espera] = minutos;
    assert.ok(espera * 60 - SUBIR_SEGUNDOS >= 30, `margen de solo ${espera * 60 - SUBIR_SEGUNDOS} s`);
});

test('el formulario dura 5 minutos, como dice el requisito', () => {
    assert.equal(SUBIR_SEGUNDOS, 300);
});
