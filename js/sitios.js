// Sitios de plantación, conteos de árboles vivos y reportes vecinales.
// Usa de app.js: mapa, mostrarPestana. Comparte window.Panel con perfil.js.
// Los permisos viven en supabase/schema.sql.
(function () {
    const ESPECIES = {
        mezquite: 'Mezquite',
        palo_verde: 'Palo verde',
        palo_fierro: 'Palo fierro',
        torote: 'Torote'
    };
    const TECNICAS = {
        cajete: 'Cajete para captar lluvia',
        acolchado: 'Acolchado en la base',
        goteo: 'Riego por goteo con agua tratada'
    };
    const ESTADOS = {
        bien: 'Se ven bien',
        algunos_secos: 'Algunos están secos',
        mayoria_secos: 'La mayoría está seca',
        falta_riego: 'Les falta riego',
        danado: 'Hay daños o vandalismo'
    };
    // Con lista de columnas: pedir "*" incluiría creado_por, que un visitante no puede leer.
    const COLUMNAS_SITIO = 'id, nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote, arboles, cajete, acolchado, goteo, en_muestra';
    const MESES_PLANTACION = [11, 12, 1, 2, 7, 8];
    const META_SUPERVIVENCIA = 80;
    const META_CALOR_CRITICO = 70;
    const LIMITES = { latMin: 28.7, latMax: 29.5, lngMin: -111.4, lngMax: -110.6 };
    const FOTO_MAX_BYTES = 1048576;

    let db = null;
    let sitios = [];
    let pendientes = {};
    let propios = new Set();
    let usuario = null;
    let miembro = null;
    let errorCarga = null;
    let capaSitios = null;
    let marcadorNuevo = null;
    let vista = 0;
    let enCuenta = false;
    let errorMiembro = null;

    document.addEventListener('DOMContentLoaded', iniciar);

    async function iniciar() {
        capaSitios = L.layerGroup().addTo(mapa);
        mapa.on('click', alTocarMapa);

        if (!window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) {
            pintar(encabezado(), aviso('Falta conectar la base de datos. Sigue los pasos de supabase/README.md.'));
            return;
        }
        if (!window.supabase) {
            pintar(encabezado(), aviso('No se pudo cargar la conexión con la base de datos. Revisa tu internet y recarga.', 'error'));
            return;
        }

        // Google vuelve con ?code= y los correos con #type=; createClient limpia la dirección al leerla.
        const consulta = new URLSearchParams(window.location.search);
        const enlace = new URLSearchParams(window.location.hash.slice(1));
        const esCorreo = ['invite', 'recovery'].includes(enlace.get('type'));
        const fallo = consulta.has('error') ? consulta : enlace.has('error') ? enlace : null;

        db = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
            auth: { flowType: esCorreo ? 'implicit' : 'pkce', detectSessionInUrl: !fallo }
        });
        document.getElementById('btn-cuenta').addEventListener('click', () => {
            if (!usuario) return verAcceso();
            pintarCuenta(el('h2', {}, 'Mi perfil'), el('p', { class: 'nota' }, 'Cargando...'));
            Panel.verPerfil();
        });
        const { data } = await db.auth.getSession();
        await cargarMiembro(data.session);
        await cargarSitios();

        if (fallo) {
            history.replaceState(null, '', window.location.pathname);
            verAcceso(mensajeAcceso(fallo));
            return;
        }
        if (usuario && esCorreo) {
            Panel.verCrearClave();
            return;
        }
        if (consulta.has('code')) {
            history.replaceState(null, '', window.location.pathname);
            if (!usuario) verAcceso('No se pudo completar el acceso con Google. Intenta de nuevo.');
            else if (!Panel.alVolverDeGoogle()) entrar();
            return;
        }
        verLista();

        const idReporte = new URLSearchParams(window.location.search).get('reportar');
        const sitio = sitios.find(s => s.id === idReporte);
        if (sitio) abrirChat(sitio);
    }

    // ---------- Datos ----------

    async function cargarMiembro(sesion) {
        usuario = sesion ? sesion.user : null;
        miembro = null;
        errorMiembro = null;
        if (usuario) {
            const { data, error } = await db.from('miembros').select('*').eq('usuario_id', usuario.id).maybeSingle();
            miembro = data;
            errorMiembro = error;
        }
        const cuenta = document.getElementById('btn-cuenta');
        cuenta.textContent = usuario ? 'Mi perfil' : 'Iniciar sesión';
        cuenta.classList.remove('hidden');
    }

    async function cargarSitios() {
        const { data, error } = await db.from('sitios')
            .select(`${COLUMNAS_SITIO}, conteos(id, fecha, vivos)`)
            .order('fecha', { ascending: false });
        errorCarga = error;
        if (error) return;

        sitios = data.map(s => ({ ...s, conteos: s.conteos.sort((a, b) => b.fecha.localeCompare(a.fecha)) }));
        pendientes = {};
        propios = new Set();
        if (miembro) {
            const { data: autores } = await db.from('sitios').select('id, creado_por, conteos(id, creado_por)');
            (autores || []).forEach(s => [s, ...s.conteos].forEach(r => { if (r.creado_por === usuario.id) propios.add(r.id); }));
            const { data: sinRevisar } = await db.from('reportes').select('sitio_id').eq('revisado', false);
            (sinRevisar || []).forEach(r => { pendientes[r.sitio_id] = (pendientes[r.sitio_id] || 0) + 1; });
        }
        dibujarSitios();
    }

    function esCoordinador() {
        return Boolean(miembro) && miembro.rol === 'coordinador';
    }

    // La base aplica la misma regla; aquí solo decide qué botones se muestran.
    function puedeCorregir(registro) {
        return Boolean(miembro) && (esCoordinador() || propios.has(registro.id));
    }

    function supervivencia(sitio) {
        return sitio.conteos.length ? Math.round(sitio.conteos[0].vivos / sitio.arboles * 100) : null;
    }

    function claseSupervivencia(pct) {
        if (pct === null) return '';
        if (pct >= META_SUPERVIVENCIA) return 'buena';
        return pct >= 50 ? 'media' : 'baja';
    }

    function dibujarSitios() {
        capaSitios.clearLayers();
        sitios.forEach(sitio => {
            const icono = L.divIcon({
                className: '',
                html: `<div class="pin ${claseSupervivencia(supervivencia(sitio))}"><i class="fas fa-seedling"></i></div>`,
                iconSize: [30, 30]
            });
            L.marker([sitio.lat, sitio.lng], { icon: icono, title: sitio.nombre, alt: `Sitio ${sitio.nombre}` })
                .on('click', () => { if (!window.eligiendoUbicacion) verSitio(sitio.id); })
                .addTo(capaSitios);
        });
    }

    function mensajeError(error) {
        if (error.code === 'P0001') return error.message;
        if (error.code === '23505') return 'Ya hay un conteo de este sitio en esa fecha.';
        if (error.code === '42501') return 'Tu cuenta no tiene permiso para hacer esto.';
        if (error.code === '23514') return 'Algún dato no es válido. Revísalo e intenta de nuevo.';
        return 'No se pudo completar. Revisa tu conexión e intenta de nuevo.';
    }

    // ---------- Utilidades de pantalla ----------

    // Los textos que escriben las personas entran siempre como texto, nunca como HTML.
    function el(etiqueta, props, ...hijos) {
        const nodo = document.createElement(etiqueta);
        Object.entries(props || {}).forEach(([clave, valor]) => {
            if (clave === 'class') nodo.className = valor;
            else if (clave.startsWith('on')) nodo.addEventListener(clave.slice(2), valor);
            else if (typeof valor === 'boolean') nodo[clave] = valor;
            else nodo.setAttribute(clave, valor);
        });
        nodo.append(...hijos.filter(h => h !== null && h !== undefined && h !== false));
        return nodo;
    }

    function boton(texto, alTocar, clase = '') {
        return el('button', { type: 'button', class: `btn ${clase}`, onclick: alTocar }, texto);
    }

    function aviso(texto, tipo = '') {
        return el('p', { class: `aviso ${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, texto);
    }

    function campo(texto, atributos) {
        return el('label', { class: 'campo' }, texto, el('input', atributos));
    }

    function casilla(texto, nombre, marcada) {
        return el('label', { class: 'check' }, el('input', { type: 'checkbox', name: nombre, checked: marcada }), texto);
    }

    function pintar(...nodos) {
        vista++;
        enCuenta = false;
        document.getElementById('tab-sitios').replaceChildren(...nodos.filter(Boolean));
        // Si la persona está viendo Colonias, la lista se actualiza sin moverla de ahí.
        if (document.getElementById('tab-colonias').classList.contains('hidden')) mostrarPestana('sitios');
        document.querySelector('.sidebar').scrollTop = 0;
        return vista;
    }

    // Acceso y perfil tienen su propio panel. Al volver a la pestaña Sitios se redibuja la lista.
    function pintarCuenta(...nodos) {
        terminarUbicacion();
        vista++;
        enCuenta = true;
        document.getElementById('tab-cuenta').replaceChildren(...nodos.filter(Boolean));
        mostrarPestana('cuenta');
        document.querySelector('.sidebar').scrollTop = 0;
        return vista;
    }

    function encabezado() {
        return el('div', {}, el('h2', {}, 'Sitios de plantación'),
            el('p', { class: 'nota' }, 'Cada jornada es un sitio. Contamos los árboles que siguen vivos, no solo los plantados.'));
    }

    function hoy() {
        return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Hermosillo' });
    }

    function fechaLarga(fecha) {
        return new Date(`${fecha.slice(0, 10)}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    // Desactiva el botón mientras se guarda, para no duplicar registros.
    async function conEspera(btn, tarea) {
        btn.disabled = true;
        try {
            return await tarea();
        } finally {
            btn.disabled = false;
        }
    }

    function minimizarPanel(si) {
        const panel = document.querySelector('.sidebar');
        if (window.innerWidth > 768) return;
        panel.style.transform = '';
        panel.classList.toggle('minimizado', si);
    }

    // ---------- Lista ----------

    function verLista(mensaje, tipo = 'ok') {
        terminarUbicacion();
        const plantados = sitios.reduce((suma, s) => suma + s.arboles, 0);
        const contados = sitios.filter(s => s.en_muestra && s.conteos.length);
        const base = contados.reduce((suma, s) => suma + s.arboles, 0);
        const vivos = contados.reduce((suma, s) => suma + s.conteos[0].vivos, 0);
        const enCritico = sitios.filter(enCalorCritico).reduce((suma, s) => suma + s.arboles, 0);

        pintar(
            encabezado(),
            mensaje && aviso(mensaje, tipo),
            usuario && !miembro && !errorMiembro && aviso('Tu cuenta todavía no está dada de alta en el comité. En "Mi perfil" ves qué falta.'),
            errorCarga && aviso('No se pudieron cargar los sitios. Revisa tu conexión y recarga la página.', 'error'),
            el('div', { class: 'resumen' },
                el('div', {}, el('strong', {}, String(sitios.length)), 'sitios'),
                el('div', {}, el('strong', {}, plantados.toLocaleString('es-MX')), 'plantados'),
                el('div', {}, el('strong', {}, base ? `${Math.round(vivos / base * 100)} %` : '—'), `vivos en muestra (meta ${META_SUPERVIVENCIA}\u00a0%)`),
                el('div', {}, el('strong', {}, plantados ? `${Math.round(enCritico / plantados * 100)} %` : '—'), `en colonias de calor crítico (meta ${META_CALOR_CRITICO}\u00a0%)`)),
            el('div', { class: 'fila' },
                miembro && boton('Registrar jornada', () => verFormulario(), 'primario'),
                sitios.length > 0 && boton('Reportar un sitio', () => abrirChat(), miembro ? '' : 'primario')),
            !sitios.length && !errorCarga && el('div', { class: 'vacio' }, el('i', { class: 'fas fa-seedling', 'aria-hidden': 'true' }),
                el('p', {}, 'Todavía no hay jornadas registradas.')),
            el('div', {}, ...sitios.map(filaSitio))
        );
    }

    function filaSitio(sitio) {
        const pct = supervivencia(sitio);
        const nuevos = pendientes[sitio.id];
        return el('button', { type: 'button', class: 'sitio-item', onclick: () => verSitio(sitio.id) },
            el('div', { class: `pin ${claseSupervivencia(pct)}` }, el('i', { class: 'fas fa-seedling' })),
            el('span', {}, el('strong', {}, sitio.nombre),
                el('small', {}, `${fechaLarga(sitio.fecha)} · ${sitio.arboles} árboles · ${pct === null ? 'sin conteo' : `${pct} % vivos`}`),
                nuevos && el('small', {}, ` · ${nuevos} ${nuevos === 1 ? 'reporte' : 'reportes'} por revisar`)));
    }

    // ---------- Acceso ----------

    function verAcceso(error) {
        terminarUbicacion();
        const estado = el('div', {}, error && aviso(error, 'error'));
        const google = el('button', { type: 'button', class: 'btn google', onclick: () => conEspera(google, async () => {
            const fallo = await entrarConGoogle();
            if (fallo) estado.replaceChildren(aviso(fallo, 'error'));
        }) }, el('img', { src: 'img/google.svg', alt: '', width: 20, height: 20 }), 'Continuar con Google');
        const enviar = el('button', { type: 'submit', class: 'btn primario' }, 'Entrar');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            conEspera(enviar, async () => {
                const { data, error } = await db.auth.signInWithPassword({ email: form.correo.value.trim(), password: form.clave.value });
                if (error) {
                    estado.replaceChildren(aviso(error.status === 400
                        ? 'El correo o la contraseña no coinciden.'
                        : 'No se pudo entrar. Revisa tu conexión e intenta de nuevo.', 'error'));
                    return;
                }
                await cargarMiembro(data.session);
                await cargarSitios();
                entrar();
            });
        } },
            campo('Correo', { name: 'correo', type: 'email', required: true, autocomplete: 'username' }),
            campo('Contraseña', { name: 'clave', type: 'password', required: true, autocomplete: 'current-password' }),
            el('div', { class: 'fila' }, enviar, boton('Cancelar', () => verLista())));

        pintarCuenta(el('h2', {}, 'Iniciar sesión'),
            el('p', { class: 'nota' }, 'Es para personas del comité. Para reportar un sitio no necesitas cuenta.'),
            estado, google, el('p', { class: 'separador' }, 'o con tu correo'), form);
    }

    // Quien entra por primera vez llega a su perfil: para completarlo o para ver que falta su alta.
    function entrar() {
        if (!miembro) Panel.verPerfil();
        else if (!miembro.comite) Panel.verPerfil('Ya entraste. Completa tu perfil para empezar.');
        else verLista();
    }

    // Devuelve un mensaje si no se pudo; si todo va bien, la página cambia a la de Google.
    async function entrarConGoogle(correo) {
        try {
            const respuesta = await fetch(`${window.SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: window.SUPABASE_ANON_KEY } });
            if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
            if (!(await respuesta.json()).external.google) return 'El acceso con Google todavía no está activado. Entra con tu correo.';
        } catch (e) {
            return 'No se pudo conectar. Revisa tu internet e intenta de nuevo.';
        }
        const { error } = await db.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/`,
                queryParams: { prompt: 'select_account', ...(correo && { login_hint: correo }) }
            }
        });
        return error ? 'No se pudo abrir el acceso con Google. Intenta de nuevo.' : null;
    }

    function mensajeAcceso(parametros) {
        const codigo = parametros.get('error_code');
        if (codigo === 'signup_disabled') return 'Esa cuenta de Google no está dada de alta. Pídele a quien coordina que te agregue con ese mismo correo.';
        if (codigo === 'otp_expired') return 'El enlace ya venció o ya se usó. Pide uno nuevo a quien coordina.';
        return 'No se completó el acceso. Intenta de nuevo.';
    }

    async function salir() {
        await db.auth.signOut();
        await cargarMiembro(null);
        await cargarSitios();
        verLista();
    }

    // ---------- Registrar jornada ----------

    function verFormulario(sitio) {
        const ubicacion = el('div');
        const temporada = el('div');
        const estado = el('div');
        const enviar = el('button', { type: 'submit', class: 'btn primario' }, sitio ? 'Guardar cambios' : 'Guardar sitio');
        const previo = sitio || { nombre: '', fecha: hoy(), comite: miembro.comite || '', en_muestra: true };

        const form = el('form', { onsubmit: evento => { evento.preventDefault(); conEspera(enviar, () => guardarSitio(form, estado, sitio)); } },
            ubicacion,
            campo('Nombre del sitio', { name: 'nombre', required: true, minlength: 3, maxlength: 80, placeholder: 'Parque, camellón o escuela', value: previo.nombre }),
            el('div', { class: 'dos' },
                campo('Fecha de la jornada', { name: 'fecha', type: 'date', required: true, max: hoy(), min: '2020-01-01', value: previo.fecha }),
                campo('Comité responsable', { name: 'comite', required: true, minlength: 3, maxlength: 80, value: previo.comite })),
            temporada,
            el('h3', {}, 'Árboles plantados'),
            el('div', { class: 'dos' }, ...Object.entries(ESPECIES).map(([clave, nombre]) =>
                campo(nombre, { name: clave, type: 'number', inputmode: 'numeric', min: 0, max: 5000, step: 1, value: previo[clave] || 0 }))),
            el('h3', {}, 'Técnica de desierto'),
            ...Object.entries(TECNICAS).map(([clave, nombre]) => casilla(nombre, clave, Boolean(previo[clave]))),
            el('h3', {}, 'Seguimiento'),
            casilla('Incluir en la muestra de conteos trimestrales', 'en_muestra', previo.en_muestra),
            estado,
            el('div', { class: 'fila' }, enviar, boton('Cancelar', () => sitio ? verSitio(sitio.id) : verLista())));

        const revisarTemporada = () => {
            const mes = Number(form.fecha.value.slice(5, 7));
            temporada.replaceChildren(...(mes && !MESES_PLANTACION.includes(mes)
                ? [aviso('Fuera de temporada: conviene plantar de noviembre a febrero o en julio y agosto. Estos árboles van a necesitar más riego.')]
                : []));
        };
        form.fecha.addEventListener('change', revisarTemporada);

        terminarUbicacion();
        pintar(el('h2', {}, sitio ? 'Corregir jornada' : 'Registrar jornada'), form);
        revisarTemporada();
        window.eligiendoUbicacion = { mostrar: contenido => ubicacion.replaceChildren(contenido) };
        document.body.classList.add('eligiendo');
        if (sitio) {
            fijarUbicacion(sitio.lat, sitio.lng);
            return;
        }
        window.eligiendoUbicacion.mostrar(pedirUbicacion('Toca el mapa donde se plantó.'));
        minimizarPanel(true);
    }

    function pedirUbicacion(texto) {
        return el('div', {}, aviso(texto), 'geolocation' in navigator && boton('Usar mi ubicación', evento => {
            const btn = evento.target;
            btn.disabled = true;
            navigator.geolocation.getCurrentPosition(
                pos => fijarUbicacion(pos.coords.latitude, pos.coords.longitude),
                () => { if (window.eligiendoUbicacion) window.eligiendoUbicacion.mostrar(aviso('No se pudo obtener tu ubicación. Toca el mapa.')); },
                { enableHighAccuracy: true, timeout: 15000 });
        }));
    }

    function alTocarMapa(evento) {
        if (window.eligiendoUbicacion) fijarUbicacion(evento.latlng.lat, evento.latlng.lng);
    }

    function fijarUbicacion(lat, lng) {
        const eleccion = window.eligiendoUbicacion;
        if (!eleccion) return;
        if (lat < LIMITES.latMin || lat > LIMITES.latMax || lng < LIMITES.lngMin || lng > LIMITES.lngMax) {
            eleccion.mostrar(pedirUbicacion('Ese punto queda fuera de Hermosillo. Toca otro lugar del mapa.'));
            return;
        }
        const colonia = coloniaEn(lat, lng);
        eleccion.punto = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), colonia: colonia ? colonia.properties.nombre : null };
        if (marcadorNuevo) marcadorNuevo.setLatLng([lat, lng]);
        else marcadorNuevo = L.marker([lat, lng], { icon: L.divIcon({ className: '', html: '<div class="pin buena"><i class="fas fa-plus"></i></div>', iconSize: [30, 30] }) }).addTo(mapa);
        eleccion.mostrar(aviso(`Ubicación: ${eleccion.punto.colonia || 'fuera de las colonias del mapa'}. Toca otro punto para cambiarla.`, 'ok'));
        minimizarPanel(false);
    }

    function terminarUbicacion() {
        window.eligiendoUbicacion = null;
        document.body.classList.remove('eligiendo');
        if (marcadorNuevo) marcadorNuevo.remove();
        marcadorNuevo = null;
        minimizarPanel(false);
    }

    function coloniaEn(lat, lng) {
        const dentroDeAnillo = anillo => {
            let dentro = false;
            for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
                const [xi, yi] = anillo[i];
                const [xj, yj] = anillo[j];
                if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) dentro = !dentro;
            }
            return dentro;
        };
        return COLONIAS_HERMOSILLO.features.find(({ geometry }) => {
            const poligonos = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
            return poligonos.some(([exterior, ...huecos]) => dentroDeAnillo(exterior) && !huecos.some(dentroDeAnillo));
        });
    }

    // Se busca por ubicación y no por nombre, para que siga funcionando si cambia el mapa de colonias.
    function enCalorCritico(sitio) {
        const colonia = coloniaEn(sitio.lat, sitio.lng);
        return Boolean(colonia) && obtenerSeveridad(diferenciaTermica(colonia.properties)) === 'critica';
    }

    async function guardarSitio(form, estado, anterior) {
        const punto = window.eligiendoUbicacion && window.eligiendoUbicacion.punto;
        const sitio = { nombre: form.nombre.value.trim(), fecha: form.fecha.value, comite: form.comite.value.trim(), en_muestra: form.en_muestra.checked };
        Object.keys(ESPECIES).forEach(clave => { sitio[clave] = Number(form[clave].value) || 0; });
        Object.keys(TECNICAS).forEach(clave => { sitio[clave] = form[clave].checked; });

        if (!punto) return estado.replaceChildren(aviso('Falta la ubicación: toca el mapa donde se plantó.', 'error'));
        if (!Object.keys(ESPECIES).some(clave => sitio[clave] > 0)) {
            return estado.replaceChildren(aviso('Escribe cuántos árboles se plantaron de al menos una especie.', 'error'));
        }

        const tabla = db.from('sitios');
        const { data, error } = await (anterior
            ? tabla.update({ ...sitio, ...punto }).eq('id', anterior.id)
            : tabla.insert({ ...sitio, ...punto })).select('id').single();
        if (error) return estado.replaceChildren(aviso(mensajeError(error), 'error'));
        terminarUbicacion();
        await cargarSitios();
        verSitio(data.id, anterior ? 'Cambios guardados.' : 'Jornada registrada.');
    }

    // ---------- Ficha del sitio ----------

    async function verSitio(id, mensaje) {
        const sitio = sitios.find(s => s.id === id);
        if (!sitio) return verLista();
        terminarUbicacion();
        mostrarPestana('sitios');
        mapa.setView([sitio.lat, sitio.lng], Math.max(mapa.getZoom(), 15));

        const pct = supervivencia(sitio);
        const tecnicas = Object.keys(TECNICAS).filter(clave => sitio[clave]).map(clave => TECNICAS[clave]);
        const reportes = el('div', {}, el('p', { class: 'nota' }, 'Cargando reportes...'));
        const conteo = miembro && el('div', {}, formularioConteo(sitio));

        const vistaActual = pintar(
            boton('← Todos los sitios', () => verLista(), 'enlace'),
            el('h2', {}, sitio.nombre),
            el('p', { class: 'nota' }, [sitio.colonia, sitio.comite, fechaLarga(sitio.fecha)].filter(Boolean).join(' · ')),
            mensaje && aviso(mensaje, 'ok'),
            el('div', { class: 'cifras' },
                el('div', {}, el('strong', {}, String(sitio.arboles)), 'plantados'),
                el('div', {}, el('strong', {}, sitio.conteos.length ? String(sitio.conteos[0].vivos) : '—'), 'vivos'),
                el('div', {}, el('strong', {}, pct === null ? '—' : `${pct} %`), `supervivencia (meta ${META_SUPERVIVENCIA}\u00a0%)`)),
            el('div', { class: 'fila' }, boton('Reportar cómo está', () => abrirChat(sitio), 'primario'), botonCompartir(sitio)),
            puedeCorregir(sitio) && accionesSitio(sitio),
            el('h3', {}, 'Especies'),
            el('p', {}, Object.keys(ESPECIES).filter(c => sitio[c]).map(c => `${ESPECIES[c]}: ${sitio[c]}`).join(' · ')),
            el('p', { class: 'nota' }, tecnicas.length ? `Técnica: ${tecnicas.join(', ').toLowerCase()}.` : 'Sin técnica de desierto registrada.'),
            el('h3', {}, 'Conteos'),
            sitio.conteos.length
                ? el('table', { class: 'tabla' },
                    el('thead', {}, el('tr', {}, el('th', {}, 'Fecha'), el('th', {}, 'Vivos'), el('th', {}, 'Supervivencia'), miembro && el('th', {}, 'Acciones'))),
                    el('tbody', {}, ...sitio.conteos.map(c => el('tr', {}, el('td', {}, fechaLarga(c.fecha)), el('td', {}, String(c.vivos)),
                        el('td', {}, `${Math.round(c.vivos / sitio.arboles * 100)} %`),
                        miembro && el('td', {}, ...accionesConteo(sitio, c, conteo))))))
                : el('p', { class: 'nota' }, 'Todavía no hay conteos.'),
            proximoConteo(sitio),
            conteo,
            el('h3', {}, 'Reportes de vecinos'),
            reportes
        );

        const nodos = await cargarReportes(sitio);
        if (vista === vistaActual) reportes.replaceChildren(...nodos);
    }

    // Quien abra el enlace llega directo al chat de este sitio. Sirve para grupos vecinales y carteles con QR.
    function botonCompartir(sitio) {
        const url = `${window.location.origin}/?reportar=${sitio.id}`;
        const compartir = boton('Compartir enlace', async () => {
            if (navigator.share) {
                try {
                    await navigator.share({ title: sitio.nombre, text: `¿Cómo están los árboles de ${sitio.nombre}? Repórtalo aquí:`, url });
                } catch (e) {
                    // La persona cerró el menú de compartir.
                }
                return;
            }
            try {
                await navigator.clipboard.writeText(url);
                compartir.textContent = 'Enlace copiado';
                setTimeout(() => { compartir.textContent = 'Compartir enlace'; }, 2500);
            } catch (e) {
                window.prompt('Copia este enlace:', url);
            }
        });
        return compartir;
    }

    function proximoConteo(sitio) {
        if (!sitio.en_muestra) return el('p', { class: 'nota' }, 'Este sitio no está en la muestra trimestral.');
        const [anio, mes, dia] = (sitio.conteos.length ? sitio.conteos[0].fecha : sitio.fecha).split('-').map(Number);
        const ultimoDia = new Date(Date.UTC(anio, mes + 3, 0)).getUTCDate();
        const toca = new Date(Date.UTC(anio, mes + 2, Math.min(dia, ultimoDia))).toISOString().slice(0, 10);
        return toca <= hoy()
            ? aviso(`Toca contar este sitio desde el ${fechaLarga(toca)}.`)
            : el('p', { class: 'nota' }, `Próximo conteo: ${fechaLarga(toca)}.`);
    }

    function accionesSitio(sitio) {
        const borrar = esCoordinador() && boton('Borrar', () => {
            if (!window.confirm(`¿Borrar "${sitio.nombre}" con todos sus conteos, reportes y fotos? No se puede deshacer.`)) return;
            conEspera(borrar, async () => {
                const { data, error: fallo } = await db.from('reportes').select('foto_path').eq('sitio_id', sitio.id);
                if (fallo) return window.alert(mensajeError(fallo));
                const fotos = data.map(r => r.foto_path).filter(Boolean);
                const { error } = await db.from('sitios').delete().eq('id', sitio.id);
                if (error) return window.alert(mensajeError(error));
                if (fotos.length) await db.storage.from('reportes').remove(fotos);
                await cargarSitios();
                verLista('Sitio borrado.');
            });
        }, 'peligro');
        return el('div', { class: 'fila' }, boton('Corregir datos', () => verFormulario(sitio)), borrar);
    }

    function accionesConteo(sitio, conteo, lugar) {
        const corregir = puedeCorregir(conteo) && boton('Corregir', () => {
            lugar.replaceChildren(formularioConteo(sitio, conteo));
            lugar.querySelector('[name=vivos]').focus();
        }, 'enlace');
        const borrar = esCoordinador() && boton('Borrar', () => {
            if (!window.confirm(`¿Borrar el conteo del ${fechaLarga(conteo.fecha)}? No se puede deshacer.`)) return;
            conEspera(borrar, async () => {
                const { error } = await db.from('conteos').delete().eq('id', conteo.id);
                if (error) return window.alert(mensajeError(error));
                await cargarSitios();
                verSitio(sitio.id, 'Conteo borrado.');
            });
        }, 'enlace');
        return [corregir, borrar].filter(Boolean).flatMap(b => [b, ' ']);
    }

    function formularioConteo(sitio, anterior) {
        const estado = el('div');
        const enviar = el('button', { type: 'submit', class: 'btn' }, anterior ? 'Guardar corrección' : 'Guardar conteo');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            conEspera(enviar, async () => {
                const datos = { fecha: form.fecha.value, vivos: Number(form.vivos.value) };
                const { error } = await (anterior
                    ? db.from('conteos').update(datos).eq('id', anterior.id)
                    : db.from('conteos').insert({ sitio_id: sitio.id, ...datos }));
                if (error) return estado.replaceChildren(aviso(mensajeError(error), 'error'));
                await cargarSitios();
                verSitio(sitio.id, anterior ? 'Conteo corregido.' : 'Conteo guardado.');
            });
        } },
            el('div', { class: 'dos' },
                campo('Fecha del conteo', { name: 'fecha', type: 'date', required: true, min: sitio.fecha, max: hoy(), value: anterior ? anterior.fecha : hoy() }),
                campo(`Árboles vivos (de ${sitio.arboles})`, { name: 'vivos', type: 'number', inputmode: 'numeric', required: true, min: 0, max: sitio.arboles, step: 1, value: anterior ? anterior.vivos : '' })),
            estado,
            el('div', { class: 'fila' }, enviar, anterior && boton('Cancelar', () => verSitio(sitio.id))));
        return form;
    }

    async function cargarReportes(sitio) {
        const { data, error } = await db.from('reportes').select('*').eq('sitio_id', sitio.id)
            .order('creado_en', { ascending: false }).limit(20);
        if (error) return [aviso('No se pudieron cargar los reportes.', 'error')];
        if (!data.length) return [el('p', { class: 'nota' }, 'Todavía no hay reportes publicados.')];

        const rutas = data.map(r => r.foto_path).filter(Boolean);
        const fotos = {};
        if (rutas.length) {
            const { data: firmadas } = await db.storage.from('reportes').createSignedUrls(rutas, 3600);
            (firmadas || []).forEach(f => { if (f.signedUrl) fotos[f.path] = f.signedUrl; });
        }
        return data.map(r => el('div', { class: 'reporte' },
            el('strong', {}, ESTADOS[r.estado]),
            el('p', { class: 'nota' }, new Date(r.creado_en).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Hermosillo' }),
                r.revisado ? '' : ' · Sin revisar: solo lo ven los comités'),
            r.comentario && el('p', {}, r.comentario),
            fotos[r.foto_path] && el('img', { src: fotos[r.foto_path], alt: `Foto del reporte: ${ESTADOS[r.estado].toLowerCase()}`, loading: 'lazy' }),
            miembro && !r.revisado && el('div', { class: 'fila' },
                boton('Publicar', evento => conEspera(evento.target, () => revisarReporte(sitio, r, true))),
                boton('Descartar', evento => {
                    if (window.confirm('¿Descartar este reporte y su foto? No se puede deshacer.')) conEspera(evento.target, () => revisarReporte(sitio, r, false));
                }, 'peligro'))));
    }

    async function revisarReporte(sitio, reporte, publicar) {
        let error = null;
        if (publicar) {
            ({ error } = await db.from('reportes').update({ revisado: true }).eq('id', reporte.id));
        } else {
            if (reporte.foto_path) ({ error } = await db.storage.from('reportes').remove([reporte.foto_path]));
            if (!error) ({ error } = await db.from('reportes').delete().eq('id', reporte.id));
        }
        if (error) return window.alert(mensajeError(error));
        await cargarSitios();
        verSitio(sitio.id, publicar ? 'Reporte publicado.' : 'Reporte descartado.');
    }

    // ---------- Chat de reportes ----------

    function abrirChat(sitioInicial) {
        const chat = document.getElementById('chat');
        const cuerpo = el('div', { class: 'chat-body', 'aria-live': 'polite' });
        const pie = el('div', { class: 'chat-pie' });
        const reporte = {};
        let urlFoto = null;

        const cerrar = () => {
            chat.classList.add('hidden');
            chat.replaceChildren();
            if (urlFoto) URL.revokeObjectURL(urlFoto);
        };
        const decir = (contenido, mio) => {
            cuerpo.append(el('div', { class: `globo ${mio ? 'yo' : ''}` }, contenido));
            cuerpo.scrollTop = cuerpo.scrollHeight;
        };
        const opciones = (...nodos) => {
            pie.replaceChildren(...nodos);
            const primero = pie.querySelector('select, input:not([type=file]), button');
            if (primero) primero.focus();
        };

        const preguntarSitio = () => {
            decir('Hola. ¿Qué sitio quieres reportar?');
            const lista = el('select', { 'aria-label': 'Sitio' }, ...sitios.map(s =>
                el('option', { value: s.id }, s.colonia ? `${s.nombre} (${s.colonia})` : s.nombre)));
            opciones(lista, boton('Continuar', () => elegirSitio(sitios.find(s => s.id === lista.value)), 'primario'));
        };
        const elegirSitio = sitio => {
            reporte.sitio = sitio;
            decir(sitio.nombre, true);
            decir('¿Cómo están los árboles en general?');
            opciones(...Object.entries(ESTADOS).map(([clave, texto]) => boton(texto, () => {
                reporte.estado = clave;
                decir(texto, true);
                preguntarFoto();
            })));
        };
        const preguntarFoto = () => {
            decir('¿Puedes mandar una foto del sitio? Procura que no salgan personas.');
            const archivo = el('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async () => {
                if (!archivo.files[0]) return;
                try {
                    reporte.foto = await reducirFoto(archivo.files[0]);
                } catch (e) {
                    decir('No pude abrir esa imagen. Prueba con otra o continúa sin foto.');
                    return;
                }
                urlFoto = URL.createObjectURL(reporte.foto);
                decir(el('img', { src: urlFoto, alt: 'Foto que vas a enviar' }), true);
                preguntarComentario();
            } });
            opciones(archivo, boton('Elegir foto', () => archivo.click(), 'primario'), boton('Sin foto', () => {
                decir('Sin foto', true);
                preguntarComentario();
            }));
        };
        const preguntarComentario = () => {
            decir('¿Quieres agregar algo más? No escribas datos personales.');
            const texto = el('input', { type: 'text', maxlength: 500, 'aria-label': 'Comentario', placeholder: 'Comentario opcional' });
            const seguir = () => {
                reporte.comentario = texto.value.trim() || null;
                decir(reporte.comentario || 'Nada más', true);
                decir('Listo para enviar. El comité lo revisa antes de publicarlo.');
                pedirEnvio();
            };
            texto.addEventListener('keydown', evento => { if (evento.key === 'Enter') seguir(); });
            opciones(texto, boton('Continuar', seguir, 'primario'));
        };
        const pedirEnvio = () => {
            const enviar = boton('Enviar reporte', () => conEspera(enviar, async () => {
                const error = await enviarReporte(reporte);
                if (error) return decir(mensajeError(error));
                decir('Gracias. Tu reporte ya le llegó al comité.');
                opciones(boton('Cerrar', cerrar, 'primario'));
            }), 'primario');
            opciones(enviar, boton('Cancelar', cerrar));
        };

        chat.replaceChildren(
            el('div', { class: 'chat-head' }, el('span', {}, 'Reporte vecinal'),
                el('button', { type: 'button', class: 'close-btn', 'aria-label': 'Cerrar', onclick: cerrar }, el('i', { class: 'fas fa-times' }))),
            cuerpo, pie);
        chat.classList.remove('hidden');
        if (sitioInicial) {
            decir('Hola. Vamos a reportar este sitio:');
            elegirSitio(sitioInicial);
        } else {
            preguntarSitio();
        }
    }

    async function enviarReporte(reporte) {
        // Si el envío falla después de subir la foto, el reintento reutiliza la misma ruta.
        if (reporte.foto && !reporte.ruta) {
            const ruta = `${reporte.sitio.id}/${crypto.randomUUID()}.jpg`;
            const { error } = await db.storage.from('reportes').upload(ruta, reporte.foto, { contentType: 'image/jpeg' });
            if (error) return error;
            reporte.ruta = ruta;
        }
        // Sin .select(): quien reporta no puede leer su reporte hasta que se revise.
        const { error } = await db.from('reportes').insert({
            sitio_id: reporte.sitio.id,
            estado: reporte.estado,
            comentario: reporte.comentario,
            foto_path: reporte.ruta || null
        });
        if (!error && miembro) {
            await cargarSitios();
            verSitio(reporte.sitio.id);
        }
        return error;
    }

    // Reduce la foto y, al volver a dibujarla, le quita los metadatos (incluida la ubicación).
    async function reducirFoto(archivo, { lado = 1280, cuadrada = false } = {}) {
        const imagen = await createImageBitmap(archivo);
        const corto = Math.min(imagen.width, imagen.height);
        const ancho = cuadrada ? corto : imagen.width;
        const alto = cuadrada ? corto : imagen.height;
        const escala = Math.min(1, lado / Math.max(ancho, alto));
        const lienzo = document.createElement('canvas');
        lienzo.width = Math.round(ancho * escala);
        lienzo.height = Math.round(alto * escala);
        lienzo.getContext('2d').drawImage(imagen, (imagen.width - ancho) / 2, (imagen.height - alto) / 2, ancho, alto,
            0, 0, lienzo.width, lienzo.height);
        for (const calidad of [0.8, 0.6, 0.4]) {
            const foto = await new Promise(resolver => lienzo.toBlob(resolver, 'image/jpeg', calidad));
            if (foto && foto.size <= FOTO_MAX_BYTES) return foto;
        }
        throw new Error('Foto demasiado grande');
    }

    window.Panel = {
        el, boton, aviso, campo, pintar, pintarCuenta, conEspera, mensajeError, reducirFoto, verLista, verAcceso, salir, entrarConGoogle,
        get db() { return db; },
        get usuario() { return usuario; },
        get miembro() { return miembro; },
        get errorMiembro() { return errorMiembro; },
        get sitios() { return sitios; },
        async recargarMiembro() {
            const { data } = await db.auth.getSession();
            await cargarMiembro(data.session);
        },
        sigueEn: numero => vista === numero,
        salirDeCuenta: () => { if (enCuenta) verLista(); }
    };
})();
