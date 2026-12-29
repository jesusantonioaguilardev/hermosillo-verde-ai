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
            return [p.nombre, p.num_agebs, p.poblacion, p.viviendas_totales, p.area_ha, p.densidad_hab_km2, p.terreno_utilizable_ha,
                d.temp.toFixed(1), d.severidad, d.arboles, d.reduccion.toFixed(2), temperaturaReferencia(), hoy()];
        });
        const encabezado = ['colonia', 'agebs', 'poblacion', 'viviendas', 'area_ha', 'densidad_hab_km2', 'terreno_utilizable_ha',
            'temp_aire_estimada_c', 'severidad', 'arboles_sugeridos', 'reduccion_superficie_c', 'temp_aire_ciudad_c', 'fecha'];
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
