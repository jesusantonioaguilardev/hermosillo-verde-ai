// Descarga de datos abiertos: colonias en CSV y sitios en GeoJSON.
// Usa de app.js los cálculos de cada colonia y de sitios.js la lista de sitios.
(function () {
    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('descargar-colonias').addEventListener('click', descargarColonias);
        document.getElementById('descargar-sitios').addEventListener('click', descargarSitios);
    });

    function guardar(contenido, tipo, nombre) {
        const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = nombre;
        enlace.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function hoy() {
        return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Hermosillo' });
    }

    function celda(valor) {
        const texto = String(valor ?? '');
        return /[",\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
    }

    function descargarColonias() {
        const filas = COLONIAS_HERMOSILLO.features.map(({ properties: p }) => {
            const d = calcularDiagnostico(p);
            return [p.nombre, p.poblacion, p.viviendas, p.manzanas, p.area_ha, p.densidad_hab_km2, p.menores_15_pct, p.mayores_65_pct,
                p.vegetacion_pct, p.temp_superficie_c, d.diferencia.toFixed(1), d.severidad, d.arboles, d.arbolesVivos,
                d.reduccion.toFixed(2), d.reduccionAire.toFixed(2), p.marginacion,
                prioridades.has(p.nombre) ? Math.round(prioridades.get(p.nombre).indice) : null];
        });
        const encabezado = ['colonia', 'poblacion', 'viviendas', 'manzanas', 'area_ha', 'densidad_hab_km2', 'menores_15_pct', 'mayores_65_pct',
            'vegetacion_pct', 'temp_superficie_c', 'diferencia_con_la_ciudad_c', 'severidad', 'arboles_a_plantar', 'arboles_adultos_necesarios',
            'reduccion_superficie_c', 'reduccion_aire_promedio_c', 'marginacion', 'prioridad'];
        // La marca inicial hace que Excel lea bien los acentos.
        guardar('\ufeff' + [encabezado, ...filas].map(f => f.map(celda).join(',')).join('\r\n'), 'text/csv;charset=utf-8', `colonias_hermosillo_${hoy()}.csv`);
    }

    function descargarSitios() {
        const estado = document.getElementById('estado-descarga');
        const sitios = window.Panel ? window.Panel.sitios : [];
        estado.textContent = sitios.length ? '' : 'Todavía no hay sitios para descargar.';
        if (!sitios.length) return;

        const features = sitios.map(({ lat, lng, nombre, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote, arboles, cajete, acolchado, goteo, en_muestra, conteos }) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [lng, lat] },
            properties: {
                nombre, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote, arboles, cajete, acolchado, goteo, en_muestra,
                conteos: conteos.map(c => ({ fecha: c.fecha, vivos: c.vivos }))
            }
        }));
        guardar(JSON.stringify({ type: 'FeatureCollection', features }, null, 2), 'application/geo+json', `sitios_hermosillo_${hoy()}.geojson`);
    }
})();
