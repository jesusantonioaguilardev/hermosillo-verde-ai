import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const leer = ruta => fs.readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');
const pagina = vm.createContext({ window: { location: {} }, document: { addEventListener() {} } });
vm.runInContext(`${leer('data/colonias_hermosillo.js')}\n${leer('js/app.js')}\nthis.salida = { mapa: COLONIAS_HERMOSILLO, calcularDiagnostico, generarJustificacion, obtenerSeveridad, calcularPrioridades };`, pagina);
const { mapa, calcularDiagnostico, generarJustificacion, obtenerSeveridad, calcularPrioridades } = pagina.salida;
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

test('la prioridad ordena a las colonias habitadas de mayor a menor', () => {
    const lista = [...calcularPrioridades(colonias).values()];
    assert.equal(lista.length, colonias.filter(c => c.poblacion >= 50).length);
    lista.forEach((c, i) => {
        assert.equal(c.lugar, i + 1);
        assert.ok(c.indice >= 0 && c.indice <= 100, c.nombre);
        if (i) assert.ok(c.indice <= lista[i - 1].indice);
    });
});

test('más calor, menos vegetación y más marginación suben la prioridad', () => {
    const base = { poblacion: 100, temp_superficie_c: 50, vegetacion_pct: 12, menores_15_pct: 20, mayores_65_pct: 5, indice_marginacion: 0.95 };
    const extremos = [
        { ...base, nombre: 'min', temp_superficie_c: 45, vegetacion_pct: 20, menores_15_pct: 5, mayores_65_pct: 0, indice_marginacion: 0.99 },
        { ...base, nombre: 'max', temp_superficie_c: 55, vegetacion_pct: 5, menores_15_pct: 40, mayores_65_pct: 20, indice_marginacion: 0.8 }
    ];
    const cambios = { calor: { temp_superficie_c: 52 }, vegetacion: { vegetacion_pct: 8 }, edades: { menores_15_pct: 30 }, marginacion: { indice_marginacion: 0.88 } };
    const indices = calcularPrioridades([...extremos, { ...base, nombre: 'base' }, ...Object.entries(cambios).map(([nombre, c]) => ({ ...base, nombre, ...c }))]);
    for (const nombre of Object.keys(cambios)) assert.ok(indices.get(nombre).indice > indices.get('base').indice, nombre);
    assert.equal(Math.round(indices.get('max').indice), 100);
    assert.equal(Math.round(indices.get('min').indice), 0);
});

test('una colonia sin edades publicadas usa solo la marginación', () => {
    const base = { poblacion: 100, temp_superficie_c: 50, vegetacion_pct: 12, mayores_65_pct: 5 };
    const lista = calcularPrioridades([
        { ...base, nombre: 'a', menores_15_pct: 10, indice_marginacion: 0.99, temp_superficie_c: 45, vegetacion_pct: 20 },
        { ...base, nombre: 'b', menores_15_pct: 40, indice_marginacion: 0.8 },
        { ...base, nombre: 'sin edades', menores_15_pct: null, mayores_65_pct: null, indice_marginacion: 0.8 }
    ]);
    assert.equal(lista.get('sin edades').partes.vulnerabilidad, 1);
});
