const CONFIG = {
    apiKey: window.OPENWEATHER_API_KEY || '',
    ciudad: "Hermosillo,MX",
    temperaturaVerano: 43,
    coordenadas: { lat: 29.0892, lng: -110.9613 },
    zoomInicial: 12,
    intervaloClimaMs: 600000,
    colores: {
        critica: '#d90429',
        alta: '#f77f00',
        moderada: '#fcbf49'
    },
    especies: {
        critica: "Mezquite (Prosopis velutina) y Palo verde (Parkinsonia florida)",
        alta: "Palo verde (Parkinsonia florida) y Palo fierro (Olneya tesota)",
        moderada: "Palo fierro (Olneya tesota) y Torote (Bursera microphylla)"
    },
    fraccionPlantable: {
        critica: 0.20,
        alta: 0.14,
        moderada: 0.08
    },
    areaCopaArbolM2: 28.27,
    // López González y col. (2021): 10 % más de vegetación se asocia con 1.1 °C menos en superficie
    reduccionPorPunto: 1.1 / 10,
    umbralCritica: 44,
    umbralAlta: 41
};

let mapa = null;
let capaColonias = null;
let sectorSeleccionado = null;
let temperaturaBase = 40.0;
let estadoClima = 'local';
let modoVerano = new URLSearchParams(window.location.search).has('verano');
let touchStartY = 0;
let touchMoveY = 0;

document.addEventListener('DOMContentLoaded', function () {
    inicializarMapa();
    configurarEventos();
    mostrarSpinner();
    cargarClimaReal();
    inicializarGestosMovil();
    setInterval(cargarClimaReal, CONFIG.intervaloClimaMs);
});

function inicializarMapa() {
    mapa = L.map('map', { tap: true }).setView(
        [CONFIG.coordenadas.lat, CONFIG.coordenadas.lng],
        CONFIG.zoomInicial
    );

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
    }).addTo(mapa);
}

function cargarClimaReal() {
    if (!CONFIG.apiKey) {
        actualizarEstadoAPI('local', temperaturaBase);
        if (!capaColonias) cargarCapaColonias();
        return;
    }

    const url = `https://api.openweathermap.org/data/2.5/weather?q=${CONFIG.ciudad}&units=metric&appid=${CONFIG.apiKey}`;

    fetch(url)
        .then(respuesta => {
            if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
            return respuesta.json();
        })
        .then(datos => {
            if (datos.main && typeof datos.main.temp === 'number') {
                temperaturaBase = Math.round(datos.main.temp * 10) / 10;
                actualizarEstadoAPI('conectado', temperaturaBase);
            } else {
                throw new Error('Respuesta sin temperatura');
            }
            if (!capaColonias) cargarCapaColonias();
            else actualizarEstilosColonias();
        })
        .catch(() => {
            actualizarEstadoAPI('local', temperaturaBase);
            if (!capaColonias) cargarCapaColonias();
        });
}

function cargarCapaColonias() {
    if (typeof COLONIAS_HERMOSILLO === 'undefined') {
        actualizarEstadoAPI('error', temperaturaBase);
        ocultarSpinner();
        return;
    }

    capaColonias = L.geoJSON(COLONIAS_HERMOSILLO, {
        style: estiloColonia,
        onEachFeature: procesarColonia
    }).addTo(mapa);

    ocultarSpinner();
}

function actualizarEstilosColonias() {
    if (!capaColonias) return;
    capaColonias.eachLayer(layer => {
        if (layer === sectorSeleccionado) return;
        layer.setStyle(estiloColonia(layer.feature));
    });
}

function ajusteIslaCalor(densidad) {
    let ajuste = ((densidad - 5000) / 25000) * 3.0;
    if (ajuste > 3.5) ajuste = 3.5;
    if (ajuste < -1.0) ajuste = -1.0;
    return ajuste;
}

function temperaturaReferencia() {
    return modoVerano ? CONFIG.temperaturaVerano : temperaturaBase;
}

function calcularTemperaturaZona(props) {
    return temperaturaReferencia() + ajusteIslaCalor(props.densidad_hab_km2);
}

function alternarVerano() {
    modoVerano = !modoVerano;
    cerrarDetalles();
    actualizarEstilosColonias();
    actualizarEstadoAPI(estadoClima, temperaturaBase);
}

function obtenerSeveridad(temp) {
    if (temp > CONFIG.umbralCritica) return 'critica';
    if (temp > CONFIG.umbralAlta) return 'alta';
    return 'moderada';
}

function obtenerColorTermico(temp) {
    return CONFIG.colores[obtenerSeveridad(temp)];
}

function estiloColonia(feature) {
    const temp = calcularTemperaturaZona(feature.properties);
    return {
        fillColor: obtenerColorTermico(temp),
        weight: 1, // Más delgado
        opacity: 0.4, // Borde muy suave
        color: '#ffffff', // Borde blanco para que se fusione limpiamente
        fillOpacity: 0.35 // Relleno translúcido "soft" para ver las calles del fondo
    };
}

function procesarColonia(feature, layer) {
    layer.bindTooltip(feature.properties.nombre, {
        permanent: false,
        direction: 'top',
        offset: [0, -10],
        className: 'colonia-tooltip',
        sticky: true
    });

    layer.on({
        click: evento => seleccionarColonia(evento.target, feature),
        mouseover: evento => resaltarAlHover(evento.target),
        mouseout: evento => deshighlightAlHover(evento.target)
    });
}

function calcularDiagnostico(props) {
    const temp = calcularTemperaturaZona(props);
    const severidad = obtenerSeveridad(temp);
    const fraccion = CONFIG.fraccionPlantable[severidad];
    const terrenoUtilizableM2 = props.terreno_utilizable_m2;

    const arboles = Math.round((terrenoUtilizableM2 * fraccion) / CONFIG.areaCopaArbolM2);

    const puntosCobertura = (arboles * CONFIG.areaCopaArbolM2 / Math.max(props.area_m2, 1)) * 100;
    const reduccion = puntosCobertura * CONFIG.reduccionPorPunto;

    return { temp, severidad, arboles, reduccion };
}

function generarJustificacion(props, diagnostico) {
    const plantillas = {
        critica: `${props.nombre} presenta una isla de calor crítica (${diagnostico.temp.toFixed(1)}°C) con densidad de ${props.densidad_hab_km2.toLocaleString()} hab/km². De sus ${props.terreno_utilizable_ha} ha de terreno utilizable, se recomienda plantar ${diagnostico.arboles.toLocaleString()} árboles nativos para generar sombra y activar evapotranspiración.`,
        alta: `${props.nombre} registra estrés térmico elevado (${diagnostico.temp.toFixed(1)}°C). Con ${props.terreno_utilizable_ha} ha de terreno utilizable disponible, ${diagnostico.arboles.toLocaleString()} árboles adaptados ayudarían a mitigar la radiación absorbida en calles y banquetas.`,
        moderada: `${props.nombre} mantiene una temperatura moderada (${diagnostico.temp.toFixed(1)}°C). Se recomienda reforestación preventiva con ${diagnostico.arboles.toLocaleString()} árboles en su terreno utilizable (${props.terreno_utilizable_ha} ha) para fortalecer corredores verdes.`
    };
    return plantillas[diagnostico.severidad];
}

function seleccionarColonia(layer, feature) {
    if (window.eligiendoUbicacion) return;
    mostrarPestana('colonias');

    const props = feature.properties;

    if (sectorSeleccionado) mapa.removeLayer(sectorSeleccionado);

    sectorSeleccionado = L.geoJSON(feature, {
        style: {
            fillColor: obtenerColorTermico(calcularTemperaturaZona(props)),
            weight: 2.5,
            opacity: 1,
            color: '#000000',
            fillOpacity: 0.7
        }
    }).addTo(mapa);

    const diagnostico = calcularDiagnostico(props);
    const especies = CONFIG.especies[diagnostico.severidad];
    const justificacion = generarJustificacion(props, diagnostico);

    document.getElementById('instruction').classList.add('hidden');
    document.getElementById('details').classList.remove('hidden');

    const sidebarElement = document.querySelector('.sidebar');
    if (sidebarElement) {
        sidebarElement.classList.remove('minimizado');
        sidebarElement.style.transform = 'translateY(0)';
    }

    document.getElementById('colonia-name').textContent = props.nombre;
    document.getElementById('colonia-temp').textContent = `${diagnostico.temp.toFixed(1)}°C`;
    document.getElementById('ageb-code').textContent = props.num_agebs;
    document.getElementById('area-total').textContent = `${props.area_ha.toLocaleString()} ha`;
    document.getElementById('poblacion-total').textContent = props.poblacion.toLocaleString();
    document.getElementById('densidad-total').textContent = `${props.densidad_hab_km2.toLocaleString()} hab/km²`;
    document.getElementById('terreno-utilizable').textContent = `${props.terreno_utilizable_ha} ha (${props.terreno_utilizable_pct}%)`;
    document.getElementById('tree-count').textContent = `${diagnostico.arboles.toLocaleString()} árboles`;
    document.getElementById('species-suggested').textContent = especies;
    document.getElementById('temp-reduction').textContent = `-${diagnostico.reduccion.toFixed(1)}°C`;

    const txtJustificacion = document.getElementById('justificacion-tecnica') || document.getElementById('ai-rationale');
    if (txtJustificacion) {
        txtJustificacion.textContent = justificacion;
    }

    window.diagnosticoActual = { props, diagnostico, justificacion, especies };

    // El panel tapa parte del mapa: a la derecha en escritorio y abajo en celular.
    const panel = document.querySelector('.sidebar');
    const enCelular = window.innerWidth <= 768;
    mapa.fitBounds(L.geoJSON(feature).getBounds(), {
        paddingTopLeft: enCelular ? [20, 100] : [40, 40],
        paddingBottomRight: enCelular ? [20, panel.offsetHeight + 20] : [panel.offsetWidth + 40, 40],
        maxZoom: 16
    });
}

function resaltarAlHover(layer) {
    if (layer !== sectorSeleccionado) {
        layer.setStyle({ weight: 2, color: '#2a9d8f', opacity: 0.9, fillOpacity: 0.6 });
    }
}

function deshighlightAlHover(layer) {
    if (capaColonias && layer !== sectorSeleccionado) {
        capaColonias.resetStyle(layer);
    }
}

function actualizarEstadoAPI(estado, temperatura) {
    estadoClima = estado;
    const statusText = document.getElementById('api-status-text');
    if (!statusText) return;

    const btnVerano = document.getElementById('toggle-verano');
    if (btnVerano) {
        btnVerano.innerHTML = modoVerano
            ? '<i class="fas fa-cloud-sun"></i> Volver al clima de hoy'
            : `<i class="fas fa-sun"></i> Ver una tarde de julio (${CONFIG.temperaturaVerano}°C)`;
    }

    if (modoVerano) {
        statusText.textContent = `Ejemplo: tarde de julio (${CONFIG.temperaturaVerano}°C en el aire)`;
        statusText.style.color = '#b30322';
    } else if (estado === 'conectado') {
        statusText.textContent = `${temperatura}°C en el aire, en vivo`;
        statusText.style.color = '#1c7468';
    } else if (estado === 'error') {
        statusText.textContent = 'Error al cargar datos';
        statusText.style.color = '#b30322';
    } else {
        statusText.textContent = `${temperatura}°C en el aire (sin conexión, valor fijo)`;
        statusText.style.color = '#9a4d00';
    }
}

function inicializarGestosMovil() {
    if (window.innerWidth > 768) return;

    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    sidebar.addEventListener('touchstart', (e) => {
        touchStartY = e.touches[0].clientY;
        sidebar.style.transition = 'none';
    }, { passive: true });

    sidebar.addEventListener('touchmove', (e) => {
        touchMoveY = e.touches[0].clientY;
        const deltaY = touchMoveY - touchStartY;

        if (deltaY > 0 && sidebar.scrollTop <= 0) {
            sidebar.style.transform = `translateY(${deltaY}px)`;
        }
    }, { passive: true });

    sidebar.addEventListener('touchend', (e) => {
        sidebar.style.transition = 'transform 0.4s cubic-bezier(0.25, 1, 0.5, 1)';
        const deltaY = touchMoveY - touchStartY;
        const alturaPanel = sidebar.offsetHeight;

        if (deltaY > alturaPanel * 0.20 && sidebar.scrollTop <= 0) {
            sidebar.classList.add('minimizado');
            sidebar.style.transform = '';
        } else {
            sidebar.classList.remove('minimizado');
            sidebar.style.transform = 'translateY(0)';
        }
        touchStartY = 0;
        touchMoveY = 0;
    });

    sidebar.addEventListener('click', (e) => {
        const topHeaderArea = e.clientY - sidebar.getBoundingClientRect().top;
        if (topHeaderArea >= 0 && topHeaderArea < 60 && sidebar.classList.contains('minimizado')) {
            sidebar.classList.remove('minimizado');
            sidebar.style.transform = 'translateY(0)';
        }
    });
}

// Sin acentos ni mayúsculas, para que "penasco" encuentre "Peñasco".
function normalizar(texto) {
    return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function configurarBuscador() {
    const entrada = document.getElementById('buscar-colonia');
    const resultados = document.getElementById('resultados-colonia');
    const maximo = 6;

    const elegir = capa => {
        entrada.value = '';
        resultados.replaceChildren();
        entrada.blur();
        seleccionarColonia(capa, capa.feature);
    };

    const mostrar = () => {
        const busqueda = normalizar(entrada.value);
        if (busqueda.length < 2 || !capaColonias) return resultados.replaceChildren();

        // Primero las que empiezan con lo escrito.
        const encontradas = capaColonias.getLayers()
            .map(capa => ({ capa, nombre: normalizar(capa.feature.properties.nombre) }))
            .filter(({ nombre }) => nombre.includes(busqueda))
            .sort((a, b) => b.nombre.startsWith(busqueda) - a.nombre.startsWith(busqueda) || a.nombre.localeCompare(b.nombre));

        const botones = encontradas.slice(0, maximo).map(({ capa }) => {
            const boton = document.createElement('button');
            boton.type = 'button';
            boton.textContent = capa.feature.properties.nombre;
            boton.addEventListener('click', () => elegir(capa));
            return boton;
        });
        const nota = document.createElement('p');
        nota.textContent = !encontradas.length ? 'No hay ninguna colonia con ese nombre en el mapa.'
            : encontradas.length > maximo ? `Y ${encontradas.length - maximo} más. Escribe más letras para acotar.` : '';
        resultados.replaceChildren(...botones, nota);
    };

    entrada.addEventListener('input', mostrar);
    entrada.addEventListener('keydown', evento => {
        const primero = resultados.querySelector('button');
        if (evento.key === 'Enter' && primero) primero.click();
    });
}

function configurarEventos() {
    const btnCerrar = document.getElementById('close-details');
    if (btnCerrar) btnCerrar.addEventListener('click', cerrarDetalles);

    const btnExportar = document.getElementById('export-btn');
    if (btnExportar) btnExportar.addEventListener('click', exportarDiagnostico);

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            mostrarPestana(btn.dataset.tab);
            if (btn.dataset.tab === 'sitios' && window.Panel) window.Panel.salirDeCuenta();
        });
    });

    configurarBuscador();
    document.querySelector('.tabs').addEventListener('keydown', evento => {
        if (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight') return;
        const otra = [...document.querySelectorAll('.tab-btn')].find(btn => btn !== document.activeElement);
        otra.focus();
        otra.click();
    });

    const btnVerano = document.getElementById('toggle-verano');
    if (btnVerano) btnVerano.addEventListener('click', alternarVerano);

    window.addEventListener('resize', () => {
        const sidebar = document.querySelector('.sidebar');
        if (sidebar && window.innerWidth > 768) {
            sidebar.classList.remove('minimizado');
            sidebar.style.transform = '';
        }
    });
}

// La cuenta usa el panel de Sitios, pero sin marcar ninguna pestaña: marcada = null.
function mostrarPestana(nombre, marcada = nombre) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        const activa = btn.dataset.tab === marcada;
        btn.classList.toggle('active', activa);
        btn.setAttribute('aria-selected', activa);
        // Una sola pestaña recibe el tabulador; entre ellas se cambia con las flechas.
        btn.tabIndex = btn.dataset.tab === nombre ? 0 : -1;
    });
    document.getElementById('tab-colonias').classList.toggle('hidden', nombre !== 'colonias');
    document.getElementById('tab-sitios').classList.toggle('hidden', nombre !== 'sitios');
}

function cerrarDetalles() {
    document.getElementById('instruction').classList.remove('hidden');
    document.getElementById('details').classList.add('hidden');
    if (sectorSeleccionado) {
        mapa.removeLayer(sectorSeleccionado);
        sectorSeleccionado = null;
    }
}

function exportarDiagnostico() {
    if (!window.diagnosticoActual) return;
    const { props, diagnostico, justificacion, especies } = window.diagnosticoActual;

    const salida = {
        fecha: new Date().toISOString(),
        colonia: props.nombre,
        area_ha: props.area_ha,
        poblacion: props.poblacion,
        densidad_hab_km2: props.densidad_hab_km2,
        terreno_utilizable_ha: props.terreno_utilizable_ha,
        terreno_utilizable_pct: props.terreno_utilizable_pct,
        temperatura_del_aire_estimada: `${diagnostico.temp.toFixed(1)}°C`,
        severidad: diagnostico.severidad,
        arboles_recomendados: diagnostico.arboles,
        especies_recomendadas: especies,
        reduccion_estimada_en_superficie: `${diagnostico.reduccion.toFixed(1)}°C`,
        justificacion_tecnica: justificacion
    };

    const blob = new Blob([JSON.stringify(salida, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagnostico_${props.nombre.replace(/\s+/g, '_')}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function mostrarSpinner() {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) spinner.classList.add('active');
}

function ocultarSpinner() {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) spinner.classList.remove('active');
}