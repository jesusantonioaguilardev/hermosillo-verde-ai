import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const leer = ruta => fs.readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');
const pagina = vm.createContext({ window: { location: {} }, document: { addEventListener() {} } });
vm.runInContext(`${leer('data/colonias_hermosillo.js')}\n${leer('js/app.js')}\nthis.salida = { mapa: COLONIAS_HERMOSILLO, calcularDiagnostico, generarJustificacion, obtenerSeveridad };`, pagina);
const { mapa, calcularDiagnostico, generarJustificacion, obtenerSeveridad } = pagina.salida;
const colonias = mapa.features.map(f => f.properties);

test('el mapa trae a casi toda la población del Censo, sin nombres repetidos', () => {
    // INEGI publica 854,700 personas por manzana; unas 1,100 viven lejos de cualquier colonia del mapa.
    const poblacion = colonias.reduce((suma, c) => suma + c.poblacion, 0);
    assert.ok(poblacion > 850000 && poblacion <= 854700, String(poblacion));
    assert.equal(new Set(colonias.map(c => c.nombre)).size, colonias.length);
    for (const c of colonias) {
        assert.ok(c.area_ha > 0 && c.vegetacion_pct >= 0 && c.vegetacion_pct <= 100, c.nombre);
        assert.ok(c.temp_superficie_c > 35 && c.temp_superficie_c < 70, c.nombre);
    }
});

test('los árboles salen de la fórmula publicada', () => {
    // 4 puntos de 10 hectáreas son 4,000 m²: 142 copas de 28.27 m², y 178 con 80 % de supervivencia.
    const d = calcularDiagnostico({ area_ha: 10, vegetacion_pct: 10, temp_superficie_c: 60, banqueta_m: 1600 });
    assert.equal(d.arbolesVivos, 142);
    assert.equal(d.arboles, 178);
    assert.equal(d.cabenEnBanqueta, 100);
    assert.equal(d.reduccion.toFixed(3), '0.450');
    assert.equal(d.reduccionAire.toFixed(2), '0.16');
});

test('quien ya alcanza la referencia no recibe árboles de más', () => {
    const d = calcularDiagnostico({ area_ha: 10, vegetacion_pct: 20, temp_superficie_c: 50, banqueta_m: 100 });
    assert.deepEqual([d.arboles, d.arbolesVivos, d.reduccion], [0, 0, 0]);
});

test('la severidad compara con el promedio de la ciudad', () => {
    assert.deepEqual([1, 0.9, -0.9, -1].map(obtenerSeveridad), ['critica', 'alta', 'alta', 'moderada']);
});

test('todas las justificaciones se leen completas', () => {
    for (const c of colonias) assert.doesNotMatch(generarJustificacion(c, calcularDiagnostico(c)), /undefined|null|NaN|Infinity/, c.nombre);
});
