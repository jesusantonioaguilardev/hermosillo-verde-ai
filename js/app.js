const CONFIG = {
    apiKey: window.OPENWEATHER_API_KEY || '',
    ciudad: "Hermosillo,MX",
    coordenadas: { lat: 29.0892, lng: -110.9613 },
    zoomInicial: 12,
    intervaloClimaMs: 600000,
    colores: {
        critica: '#d90429',
        alta: '#f77f00',
        moderada: '#fcbf49'
    },
    // Diferencia en °C contra el promedio de superficie de la ciudad
    umbralCritica: 1,
    umbralAlta: -1,
    // Fuentes y límites de estas cifras: metodologia.html
    metaVegetacionPct: 14,
    areaCopaArbolM2: 28.27,
    supervivencia: 0.8,
    superficiePorPunto: 0.1125,
    airePorPunto: 0.04,
    metrosPorArbolEnBanqueta: 16,
    pesosPrioridad: { calor: 0.4, vegetacion: 0.3, vulnerabilidad: 0.3 },
    minimoParaPrioridad: 50,
    coloresPrioridad: { primero: '#7b1fa2', despues: '#b57edc', final: '#e6d5f2', sinDato: '#b8bfbc' },
    especies: ['Mezquite (Prosopis velutina)', 'Palo verde (Parkinsonia florida)', 'Palo fierro (Olneya tesota)', 'Torote (Bursera microphylla)']
};

const NOMBRE_SEVERIDAD = { critica: 'Crítica', alta: 'Alta', moderada: 'Moderada' };

let prioridades = new Map();
let vistaMapa = 'calor';
let mapa = null;
let capaColonias = null;
let sectorSeleccionado = null;
let temperaturaAire = null;
let touchStartY = 0;
let touchMoveY = 0;

document.addEventListener('DOMContentLoaded', function () {
    inicializarMapa();
    configurarEventos();
    mostrarSpinner();
    cargarCapaColonias();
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

// El clima en vivo es solo informativo: el mapa usa mediciones de satélite que no cambian con la hora.
function cargarClimaReal() {
    if (!CONFIG.apiKey) return mostrarClima();

    fetch(`https://api.openweathermap.org/data/2.5/weather?q=${CONFIG.ciudad}&units=metric&appid=${CONFIG.apiKey}`)
        .then(respuesta => {
            if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
            return respuesta.json();
        })
        .then(datos => {
            if (!datos.main || typeof datos.main.temp !== 'number') throw new Error('Respuesta sin temperatura');
            temperaturaAire = Math.round(datos.main.temp * 10) / 10;
        })
        .catch(() => { temperaturaAire = null; })
        .finally(mostrarClima);
}

function cargarCapaColonias() {
    if (typeof COLONIAS_HERMOSILLO === 'undefined') {
        document.getElementById('instruction').textContent = 'No se pudieron cargar las colonias. Recarga la página.';
        ocultarSpinner();
        return;
    }

    prioridades = calcularPrioridades(COLONIAS_HERMOSILLO.features.map(f => f.properties));
    capaColonias = L.geoJSON(COLONIAS_HERMOSILLO, {
        style: estiloColonia,
        onEachFeature: procesarColonia
    }).addTo(mapa);
    mostrarPrimeras();

    ocultarSpinner();
}

// Cuánto más caliente (o fresca) está la superficie de la colonia que la de la ciudad.
function diferenciaTermica(props) {
    return props.temp_superficie_c - COLONIAS_HERMOSILLO.ciudad.temp_superficie_c;
}

function obtenerSeveridad(diferencia) {
    if (diferencia >= CONFIG.umbralCritica) return 'critica';
    if (diferencia > CONFIG.umbralAlta) return 'alta';
    return 'moderada';
}

function obtenerColorTermico(diferencia) {
    return CONFIG.colores[obtenerSeveridad(diferencia)];
}

function colorColonia(props) {
    if (vistaMapa === 'calor') return obtenerColorTermico(diferenciaTermica(props));
    const prioridad = prioridades.get(props.nombre);
    return CONFIG.coloresPrioridad[prioridad ? prioridad.grupo : 'sinDato'];
}

function cambiarVista(vista) {
    vistaMapa = vista;
    document.querySelectorAll('.vista-btn').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.vista === vista));
    document.getElementById('leyenda-calor').classList.toggle('hidden', vista !== 'calor');
    document.getElementById('leyenda-prioridad').classList.toggle('hidden', vista !== 'prioridad');
    document.querySelector('.primeras').open = vista === 'prioridad';
    capaColonias.eachLayer(capa => capa.setStyle(estiloColonia(capa.feature)));
    if (sectorSeleccionado) sectorSeleccionado.eachLayer(capa => capa.setStyle({ fillColor: colorColonia(capa.feature.properties) }));
}

function mostrarPrimeras() {
    const lista = document.getElementById('lista-prioridad');
    lista.replaceChildren(...[...prioridades.values()].slice(0, 10).map(({ nombre, indice }) => {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.textContent = nombre;
        const valor = document.createElement('span');
        valor.textContent = Math.round(indice);
        boton.append(valor);
        boton.addEventListener('click', () => {
            const capa = capaColonias.getLayers().find(c => c.feature.properties.nombre === nombre);
            seleccionarColonia(capa, capa.feature);
        });
        const fila = document.createElement('li');
        fila.append(boton);
        return fila;
    }));
}

function mostrarPrioridad(nombre) {
    const prioridad = prioridades.get(nombre);
    document.getElementById('prioridad-valor').textContent = prioridad
        ? `${Math.round(prioridad.indice)} de 100 · lugar ${prioridad.lugar} de ${prioridad.total}`
        : 'Sin índice: viven muy pocas personas';
    document.getElementById('prioridad-partes').classList.toggle('hidden', !prioridad);
    if (!prioridad) return;
    Object.entries(prioridad.partes).forEach(([clave, valor]) => {
        const medidor = document.getElementById(`parte-${clave}`);
        medidor.value = valor;
        medidor.textContent = `${Math.round(valor * 100)} %`;
    });
}

function estiloColonia(feature) {
    return {
        fillColor: colorColonia(feature.properties),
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

// Lleva los valores a 0-1. Se recorta en los percentiles 5 y 95 para que un caso extremo no aplaste a los demás.
function normalizador(valores) {
    const orden = [...valores].sort((a, b) => a - b);
    const percentil = p => orden[Math.round(p * (orden.length - 1))];
    const [minimo, maximo] = [percentil(0.05), percentil(0.95)];
    return valor => Math.min(1, Math.max(0, (valor - minimo) / (maximo - minimo)));
}

// Índice de 0 a 100 y lugar de cada colonia habitada. Las fórmulas se explican en metodologia.html.
function calcularPrioridades(colonias) {
    const habitadas = colonias.filter(c => c.poblacion >= CONFIG.minimoParaPrioridad);
    const conEdades = c => c.menores_15_pct !== null;
    const dependientes = c => c.menores_15_pct + c.mayores_65_pct;
    const calor = normalizador(habitadas.map(c => c.temp_superficie_c));
    const falta = normalizador(habitadas.map(c => -c.vegetacion_pct));
    const edades = normalizador(habitadas.filter(conEdades).map(dependientes));
    // En el índice de CONAPO, un valor más bajo significa más marginación.
    const marginacion = normalizador(habitadas.map(c => -c.indice_marginacion));
    const pesos = CONFIG.pesosPrioridad;

    return new Map(habitadas.map(c => {
        const pobreza = marginacion(-c.indice_marginacion);
        const partes = {
            calor: calor(c.temp_superficie_c),
            vegetacion: falta(-c.vegetacion_pct),
            // INEGI oculta las edades en algunas colonias chicas; ahí solo cuenta la marginación.
            vulnerabilidad: conEdades(c) ? (edades(dependientes(c)) + pobreza) / 2 : pobreza
        };
        const indice = 100 * Object.keys(pesos).reduce((suma, clave) => suma + pesos[clave] * partes[clave], 0);
        return { nombre: c.nombre, partes, indice };
    }).sort((a, b) => b.indice - a.indice).map((c, i, todas) => {
        const grupo = i < todas.length / 4 ? 'primero' : i < todas.length / 2 ? 'despues' : 'final';
        return [c.nombre, { ...c, lugar: i + 1, total: todas.length, grupo }];
    }));
}

function calcularDiagnostico(props) {
    const diferencia = diferenciaTermica(props);
    const areaM2 = props.area_ha * 10000;

    // Árboles adultos que faltan para llegar a la vegetación de referencia, y cuántos plantar contando los que no sobreviven.
    const puntosFaltantes = Math.max(0, CONFIG.metaVegetacionPct - props.vegetacion_pct);
    const arbolesVivos = Math.ceil(puntosFaltantes / 100 * areaM2 / CONFIG.areaCopaArbolM2);
    const arboles = Math.ceil(arbolesVivos / CONFIG.supervivencia);

    return {
        diferencia,
        severidad: obtenerSeveridad(diferencia),
        arbolesVivos,
        arboles,
        cabenEnBanqueta: Math.round(props.banqueta_m / CONFIG.metrosPorArbolEnBanqueta),
        reduccion: puntosFaltantes * CONFIG.superficiePorPunto,
        reduccionAire: puntosFaltantes * CONFIG.airePorPunto
    };
}

function numero(valor) {
    return valor.toLocaleString('es-MX');
}

function grados(valor) {
    return valor < 0.05 ? 'menos de 0.1 °C' : `${valor.toFixed(1)} °C`;
}

function generarJustificacion(props, d) {
    const { ciudad } = COLONIAS_HERMOSILLO;
    const contraCiudad = Math.abs(d.diferencia) < 0.05 ? 'igual que el promedio de la ciudad'
        : `${Math.abs(d.diferencia).toFixed(1)} °C ${d.diferencia > 0 ? 'más' : 'menos'} que el promedio de la ciudad`;
    const partes = [
        `En el ${ciudad.periodo}, la superficie de esta zona promedió ${props.temp_superficie_c.toFixed(1)} °C a media mañana, ${contraCiudad}.`
    ];

    if (d.arboles) {
        partes.push(`Su vegetación cubre cerca de ${props.vegetacion_pct.toFixed(1)} %; la referencia es ${CONFIG.metaVegetacionPct} %, la de Tucson, en el mismo desierto.`);
        partes.push(`Para alcanzarla faltan ${numero(d.arbolesVivos)} árboles adultos con copa de 6 m. Como la meta es que sobreviva 80 %, conviene plantar ${numero(d.arboles)}.`);
        partes.push(d.arboles <= d.cabenEnBanqueta
            ? `Podrían caber en sus banquetas (espacio para unos ${numero(d.cabenEnBanqueta)}).`
            : `En sus banquetas caben unos ${numero(d.cabenEnBanqueta)}; el resto necesita parques, camellones, estacionamientos o lotes.`);
        partes.push(`Ya adultos, se asocian con una baja de ${grados(d.reduccion)} en la superficie y de ${grados(d.reduccionAire)} en el aire, en promedio.`);
    } else {
        partes.push(`Su vegetación, cerca de ${props.vegetacion_pct.toFixed(1)} %, ya alcanza la referencia de ${CONFIG.metaVegetacionPct} %. Lo prioritario es conservar los árboles que tiene y reponer los que se pierdan.`);
    }

    if (props.menores_15_pct !== null && props.poblacion >= 50) {
        partes.push(`Viven aquí ${numero(props.poblacion)} personas: ${Math.round(props.menores_15_pct)} % son menores de 15 años y ${Math.round(props.mayores_65_pct)} % tienen 65 o más, los grupos más vulnerables al calor.`);
    }
    const prioridad = prioridades.get(props.nombre);
    if (prioridad) partes.push(`Es el lugar ${prioridad.lugar} de ${prioridad.total} en prioridad para plantar.`);
    return partes.join(' ');
}

function textoEspecies(arboles) {
    const nombres = CONFIG.especies.join(', ');
    return arboles >= 8 ? `Mezcla de ${nombres}: unos ${numero(Math.round(arboles / 4))} de cada una` : nombres;
}

function seleccionarColonia(layer, feature) {
    if (window.eligiendoUbicacion) return;
    mostrarPestana('colonias');

    const props = feature.properties;

    if (sectorSeleccionado) mapa.removeLayer(sectorSeleccionado);

    sectorSeleccionado = L.geoJSON(feature, {
        style: {
            fillColor: colorColonia(props),
            weight: 3,
            opacity: 1,
            color: '#17281f',
            fillOpacity: 0.45
        }
    }).addTo(mapa);

    const diagnostico = calcularDiagnostico(props);
    const especies = textoEspecies(diagnostico.arboles);
    const justificacion = generarJustificacion(props, diagnostico);

    document.getElementById('instruction').classList.add('hidden');
    document.getElementById('details').classList.remove('hidden');

    const sidebarElement = document.querySelector('.sidebar');
    if (sidebarElement) {
        sidebarElement.classList.remove('minimizado');
        sidebarElement.style.transform = 'translateY(0)';
    }

    document.getElementById('colonia-name').textContent = props.nombre;
    document.getElementById('colonia-temp').textContent = `${props.temp_superficie_c.toFixed(1)} °C`;
    document.getElementById('colonia-diferencia').textContent = `en la superficie, ${diagnostico.diferencia > 0 ? '+' : ''}${diagnostico.diferencia.toFixed(1)} °C contra la ciudad`;
    const severidad = document.getElementById('colonia-severidad');
    severidad.textContent = `Severidad ${NOMBRE_SEVERIDAD[diagnostico.severidad].toLowerCase()}`;
    severidad.className = `etiqueta ${diagnostico.severidad}`;
    mostrarPrioridad(props.nombre);
    document.getElementById('marginacion').textContent = props.marginacion;
    document.getElementById('vegetacion').textContent = `${props.vegetacion_pct.toFixed(1)} %`;
    document.getElementById('viviendas').textContent = numero(props.viviendas);
    document.getElementById('area-total').textContent = `${props.area_ha.toLocaleString()} ha`;
    document.getElementById('poblacion-total').textContent = props.poblacion.toLocaleString();
    document.getElementById('densidad-total').textContent = `${props.densidad_hab_km2.toLocaleString()} hab/km²`;
    document.getElementById('tree-count').textContent = numero(diagnostico.arboles);
    document.getElementById('tree-nota').textContent = diagnostico.arboles ? 'árboles a plantar' : 'árboles faltantes: conserva los que hay';
    document.getElementById('species-suggested').textContent = especies;
    document.getElementById('temp-reduction').textContent = diagnostico.arboles ? grados(diagnostico.reduccion).replace('menos de ', '<').replace(' ', '\u00a0') : '—';

    const txtJustificacion = document.getElementById('justificacion-tecnica') || document.getElementById('ai-rationale');
    if (txtJustificacion) {
        txtJustificacion.textContent = justificacion;
    }

    window.diagnosticoActual = { props, diagnostico, justificacion, especies };

    // El panel tapa parte del mapa: a la derecha en escritorio y abajo en celular.
    const panel = document.querySelector('.sidebar');
    const enCelular = window.innerWidth <= 768;
    panel.scrollTop = enCelular ? document.getElementById('details').offsetTop : 0;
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

function mostrarClima() {
    document.getElementById('api-status-text').textContent = temperaturaAire === null
        ? 'Sin datos del clima por ahora'
        : `Aire en Hermosillo ahora: ${temperaturaAire} °C`;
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
    document.querySelectorAll('.vista-btn').forEach(btn => btn.addEventListener('click', () => cambiarVista(btn.dataset.vista)));
    document.querySelector('.tabs').addEventListener('keydown', evento => {
        if (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight') return;
        const otra = [...document.querySelectorAll('.tab-btn')].find(btn => btn !== document.activeElement);
        otra.focus();
        otra.click();
    });

    window.addEventListener('resize', () => {
        const sidebar = document.querySelector('.sidebar');
        if (sidebar && window.innerWidth > 768) {
            sidebar.classList.remove('minimizado');
            sidebar.style.transform = '';
        }
    });
}

// "cuenta" no es una pestaña: se abre con el botón de arriba y deja las dos pestañas sin marcar.
function mostrarPestana(nombre) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        const activa = btn.dataset.tab === nombre;
        btn.classList.toggle('active', activa);
        btn.setAttribute('aria-selected', activa);
        // Una sola pestaña recibe el tabulador; entre ellas se cambia con las flechas.
        btn.tabIndex = activa || (nombre === 'cuenta' && btn.dataset.tab === 'colonias') ? 0 : -1;
    });
    ['colonias', 'sitios', 'cuenta'].forEach(panel =>
        document.getElementById(`tab-${panel}`).classList.toggle('hidden', panel !== nombre));
    document.getElementById('btn-cuenta').classList.toggle('activo', nombre === 'cuenta');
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
        viviendas: props.viviendas,
        vegetacion_pct: props.vegetacion_pct,
        temperatura_superficie_c: props.temp_superficie_c,
        diferencia_con_la_ciudad_c: Number(diagnostico.diferencia.toFixed(1)),
        severidad: diagnostico.severidad,
        marginacion: props.marginacion,
        prioridad: prioridades.has(props.nombre) ? Math.round(prioridades.get(props.nombre).indice) : null,
        arboles_a_plantar: diagnostico.arboles,
        arboles_adultos_necesarios: diagnostico.arbolesVivos,
        especies_recomendadas: especies,
        reduccion_superficie_c: Number(diagnostico.reduccion.toFixed(2)),
        reduccion_aire_promedio_c: Number(diagnostico.reduccionAire.toFixed(2)),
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