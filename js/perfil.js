// Perfil del comité: contraseña nueva, datos propios y equipo.
// Usa window.Panel de sitios.js. Los permisos viven en migrations/.
// La foto de perfil y el borrado de la cuenta propia llegan con la función de fotos (fase 4 de la mudanza a AWS).
(function () {
    const P = window.Panel;
    const { el, boton, aviso, campo } = P;
    const CLAVE_MINIMA = 10;
    const ROLES = { comite: 'Comité', coordinador: 'Coordinación' };

    // ---------- Contraseña nueva ----------

    // Se llega desde el enlace del correo ("Olvidé mi contraseña" o la primera vez): el enlace trae el token.
    P.verNuevaClave = function (token) {
        const estado = el('div');
        const enviar = el('button', { type: 'submit', class: 'btn primario' }, 'Guardar contraseña');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            if (form.clave.value !== form.repetir.value) {
                return estado.replaceChildren(aviso('Las contraseñas no coinciden.', 'error'));
            }
            P.conEspera(enviar, async () => {
                const { error } = await P.db.auth.resetPassword({ token, newPassword: form.clave.value });
                if (error) {
                    return estado.replaceChildren(aviso(errorClave(error), 'error'),
                        error.code === 'INVALID_TOKEN' && boton('Pedir otro enlace', () => P.verAcceso()));
                }
                P.verAcceso('Contraseña guardada. Entra con tu correo y tu contraseña nueva.', 'ok');
            });
        } },
            campo(`Contraseña nueva (mínimo ${CLAVE_MINIMA} caracteres)`, { name: 'clave', type: 'password', required: true, minlength: CLAVE_MINIMA, autocomplete: 'new-password' }),
            campo('Repite la contraseña', { name: 'repetir', type: 'password', required: true, autocomplete: 'new-password' }),
            estado, enviar);

        P.pintarCuenta(el('h2', {}, 'Elige tu contraseña'),
            el('p', { class: 'nota' }, 'Usa una que no tengas en otro sitio.'), form);
    };

    function errorClave(error) {
        if (error.code === 'PASSWORD_TOO_SHORT') return `Esa contraseña es muy corta. Usa ${CLAVE_MINIMA} caracteres o más.`;
        if (error.code === 'INVALID_TOKEN') return 'El enlace ya venció o ya se usó. Pide uno nuevo con "Olvidé mi contraseña".';
        return P.mensajeError(error);
    }

    // ---------- Perfil ----------

    // La cuenta existe, pero nadie la ha agregado al comité (o la quitaron).
    function verSinAlta(mensaje) {
        const revisar = boton('Revisar de nuevo', () => P.conEspera(revisar, () => P.verPerfil()), 'primario');
        P.pintarCuenta(
            el('h2', {}, 'Mi perfil'),
            mensaje && aviso(mensaje, 'ok'),
            el('div', { class: 'perfil-foto' }, avatar({ nombre: P.usuario.email }, 'grande'),
                el('div', {}, el('strong', {}, P.usuario.email))),
            P.errorMiembro
                ? aviso('No se pudo cargar tu perfil. Revisa tu conexión e intenta de nuevo.', 'error')
                : aviso('Entraste bien, pero esta cuenta todavía no está dada de alta en el comité. Pídele a quien coordina que la agregue con este mismo correo.'),
            el('div', { class: 'fila' }, revisar, boton('Cerrar sesión', P.salir)));
    }

    P.verPerfil = async function (mensaje) {
        await P.recargarMiembro();
        const yo = P.miembro;
        if (!P.usuario) return P.verAcceso('Tu sesión terminó. Entra de nuevo.');
        if (!yo) return verSinAlta();

        const estado = el('div');
        const equipo = el('div', {}, el('p', { class: 'nota' }, 'Cargando...'));
        const guardar = el('button', { type: 'submit', class: 'btn primario' }, 'Guardar cambios');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            P.conEspera(guardar, async () => {
                const error = P.sinPermiso(await P.db.from('miembros')
                    .update({ nombre: form.nombre.value.trim(), comite: form.comite.value.trim() || null })
                    .eq('usuario_id', yo.usuario_id).select('usuario_id'));
                if (error) return estado.replaceChildren(aviso(P.mensajeError(error), 'error'));
                P.verPerfil('Cambios guardados.');
            });
        } },
            campo('Nombre', { name: 'nombre', required: true, maxlength: 80, autocomplete: 'name', value: yo.nombre }),
            campo('Comité', { name: 'comite', minlength: 3, maxlength: 80, value: yo.comite || '' }),
            estado, guardar);

        const vista = P.pintarCuenta(
            el('h2', {}, 'Mi perfil'),
            mensaje && aviso(mensaje, 'ok'),
            el('div', { class: 'perfil-foto' }, avatar(yo, 'grande')),
            el('p', { class: 'nota' }, `${P.usuario.email} · ${ROLES[yo.rol]}`),
            el('p', { class: 'nota' }, 'Tu nombre y comité solo los ve el comité. Tu correo solo lo ves tú.'),
            form,
            el('h3', {}, 'Equipo'),
            equipo,
            yo.rol === 'coordinador' && boton('Ver bitácora de cambios', verBitacora),
            el('h3', {}, 'Tus datos'),
            el('div', { class: 'fila' }, boton('Descargar mis datos', descargarDatos)),
            el('p', { class: 'nota' }, 'Borrar tu cuenta desde la página todavía no está disponible.'),
            boton('Cerrar sesión', P.salir, 'enlace')
        );

        const { data, error } = await P.db.from('miembros').select('*').order('nombre');
        if (!P.sigueEn(vista)) return;
        if (error) return equipo.replaceChildren(aviso('No se pudo cargar el equipo.', 'error'));

        equipo.replaceChildren(...data.map(m => filaMiembro(m, yo)));
    };

    function avatar(miembro, clase = '') {
        const iniciales = miembro.nombre.trim().split(/\s+/).slice(0, 2).map(p => [...p][0].toUpperCase()).join('');
        return el('div', { class: `avatar ${clase}`, 'aria-hidden': 'true' }, iniciales);
    }

    // ---------- Equipo ----------

    function filaMiembro(miembro, yo) {
        const imagen = avatar(miembro);
        const esYo = miembro.usuario_id === yo.usuario_id;
        const datos = el('span', {}, el('strong', {}, esYo ? `${miembro.nombre} (tú)` : miembro.nombre),
            [miembro.comite, ROLES[miembro.rol]].filter(Boolean).join(' · '));
        if (yo.rol !== 'coordinador' || esYo) return el('div', { class: 'miembro' }, imagen, datos);

        const rol = el('select', { 'aria-label': `Rol de ${miembro.nombre}`, onchange: async () => {
            const { error } = await P.db.rpc('cambiar_rol', { miembro: miembro.usuario_id, nuevo_rol: rol.value });
            if (error) {
                rol.value = miembro.rol;
                return window.alert(P.mensajeError(error));
            }
            P.verPerfil(`${miembro.nombre} ahora tiene el rol ${ROLES[rol.value]}.`);
        } }, ...Object.entries(ROLES).map(([clave, texto]) => el('option', { value: clave, selected: clave === miembro.rol }, texto)));

        const quitar = boton('Quitar', () => {
            if (!window.confirm(`¿Quitar a ${miembro.nombre} del comité? Ya no podrá registrar ni revisar nada. Los sitios que registró se conservan.`)) return;
            P.conEspera(quitar, async () => {
                const { error } = await P.db.rpc('quitar_miembro', { miembro: miembro.usuario_id });
                if (error) return window.alert(P.mensajeError(error));
                P.verPerfil(`${miembro.nombre} ya no tiene acceso.`);
            });
        }, 'peligro');
        return el('div', { class: 'miembro' }, imagen, datos, rol, quitar);
    }

    // ---------- Bitácora ----------

    const CAMPOS = {
        nombre: 'nombre', lat: 'ubicación', lng: 'ubicación', colonia: 'colonia', fecha: 'fecha', comite: 'comité', mezquite: 'mezquites',
        palo_verde: 'palos verdes', palo_fierro: 'palos fierro', torote: 'torotes', cajete: 'cajete', acolchado: 'acolchado', goteo: 'goteo',
        en_muestra: 'muestra', vivos: 'árboles vivos'
    };

    function describir({ accion, tabla, sitio, persona, cambios }) {
        const alguien = persona || 'una persona que ya no está';
        if (tabla === 'miembros') {
            if (accion === 'insert') return `Dio de alta a ${alguien}`;
            if (accion === 'delete') return 'Quitó a una persona del comité';
            return `Cambió el rol de ${alguien} a ${ROLES[cambios.rol[1]]}`;
        }
        if (tabla === 'reportes') return `${accion === 'delete' ? 'Borró' : 'Publicó'} un reporte de ${sitio}`;
        const cosa = tabla === 'conteos' ? `un conteo de ${sitio}` : sitio;
        if (accion === 'insert') return `Registró ${cosa}`;
        if (accion === 'delete') return `Borró ${cosa}`;
        const texto = valor => valor === true ? 'sí' : valor === false ? 'no' : valor ?? 'vacío';
        const detalles = Object.entries(cambios).filter(([campo]) => campo !== 'lng').map(([campo, [antes, despues]]) =>
            campo === 'lat' ? 'ubicación' : `${CAMPOS[campo] || campo}: ${texto(antes)} → ${texto(despues)}`);
        return `Corrigió ${cosa} (${detalles.join(', ') || 'ubicación'})`;
    }

    async function verBitacora() {
        const lista = el('div', {}, el('p', { class: 'nota' }, 'Cargando...'));
        const vista = P.pintarCuenta(boton('← Mi perfil', () => P.verPerfil(), 'enlace'), el('h2', {}, 'Bitácora de cambios'),
            el('p', { class: 'nota' }, 'Los últimos 100 cambios. Solo la ve la coordinación y nadie puede editarla desde la página.'), lista);
        const { data, error } = await P.db.rpc('ver_bitacora');
        if (!P.sigueEn(vista)) return;
        if (error) return lista.replaceChildren(aviso('No se pudo cargar la bitácora.', 'error'));
        if (!data.length) return lista.replaceChildren(el('p', { class: 'nota' }, 'Todavía no hay cambios anotados.'));
        lista.replaceChildren(...data.map(b => el('div', { class: 'reporte' },
            el('strong', {}, describir(b)),
            el('p', { class: 'nota' }, `${b.autor || 'Cuenta que ya no está, o cambio hecho por administración'} · ${new Date(b.momento).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Hermosillo' })}`))));
    }

    // ---------- Datos propios ----------

    async function descargarDatos() {
        const { data, error } = await P.db.rpc('mis_datos');
        if (error) return window.alert(P.mensajeError(error));
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        el('a', { href: url, download: 'mis_datos_hermosillo_verde.json' }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
})();
