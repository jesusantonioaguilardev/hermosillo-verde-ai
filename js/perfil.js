// Perfil del comité: contraseña inicial, datos propios, foto y equipo.
// Usa window.Panel de sitios.js. Los permisos viven en supabase/schema.sql.
(function () {
    const P = window.Panel;
    const { el, boton, aviso, campo } = P;
    const CLAVE_MINIMA = 10;
    const MARCA_BORRAR = 'hv-borrar-cuenta';
    const ROLES = { comite: 'Comité', coordinador: 'Coordinación' };

    // ---------- Contraseña inicial ----------

    P.verCrearClave = function () {
        const estado = el('div');
        const enviar = el('button', { type: 'submit', class: 'btn primario' }, 'Guardar contraseña');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            if (form.clave.value !== form.repetir.value) {
                return estado.replaceChildren(aviso('Las contraseñas no coinciden.', 'error'));
            }
            P.conEspera(enviar, async () => {
                const { error } = await P.db.auth.updateUser({ password: form.clave.value });
                if (error) return estado.replaceChildren(aviso(errorClave(error), 'error'));
                if (P.miembro) P.verPerfil('Contraseña guardada. Revisa tu perfil.');
                else verSinAlta('Contraseña guardada.');
            });
        } },
            el('input', { type: 'email', class: 'hidden', autocomplete: 'username', value: P.usuario.email, readonly: '' }),
            campo(`Contraseña (mínimo ${CLAVE_MINIMA} caracteres)`, { name: 'clave', type: 'password', required: true, minlength: CLAVE_MINIMA, autocomplete: 'new-password' }),
            campo('Repite la contraseña', { name: 'repetir', type: 'password', required: true, autocomplete: 'new-password' }),
            estado, enviar);

        P.pintarCuenta(el('h2', {}, 'Crea tu contraseña'),
            el('p', { class: 'nota' }, `Cuenta: ${P.usuario.email}. Usa una que no tengas en otro sitio.`), form);
    };

    function errorClave(error) {
        if (error.code === 'weak_password') return 'Esa contraseña es muy débil. Prueba con una más larga.';
        if (error.code === 'same_password') return 'Escribe una contraseña distinta a la anterior.';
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
        const avatarPropio = avatar(yo, 'grande');
        const equipo = el('div', {}, el('p', { class: 'nota' }, 'Cargando...'));
        const guardar = el('button', { type: 'submit', class: 'btn primario' }, 'Guardar cambios');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            P.conEspera(guardar, async () => {
                const { error } = await P.db.from('miembros')
                    .update({ nombre: form.nombre.value.trim(), comite: form.comite.value.trim() || null })
                    .eq('usuario_id', yo.usuario_id);
                if (error) return estado.replaceChildren(aviso(P.mensajeError(error), 'error'));
                P.verPerfil('Cambios guardados.');
            });
        } },
            campo('Nombre', { name: 'nombre', required: true, maxlength: 80, autocomplete: 'name', value: yo.nombre }),
            campo('Comité', { name: 'comite', minlength: 3, maxlength: 80, value: yo.comite || '' }),
            estado, guardar);

        const archivo = el('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: () => {
            if (archivo.files[0]) P.conEspera(cambiar, () => cambiarFoto(yo, archivo.files[0]));
        } });
        const cambiar = boton(yo.foto_path ? 'Cambiar foto' : 'Agregar foto', () => archivo.click());
        const quitar = yo.foto_path && boton('Quitar foto', () => P.conEspera(quitar, () => cambiarFoto(yo, null)));

        const limpieza = el('div');
        const vista = P.pintarCuenta(
            el('h2', {}, 'Mi perfil'),
            mensaje && aviso(mensaje, 'ok'),
            el('div', { class: 'perfil-foto' }, avatarPropio, el('div', {}, archivo, cambiar, quitar || null)),
            el('p', { class: 'nota' }, `${P.usuario.email} · ${ROLES[yo.rol]}`),
            el('p', { class: 'nota' }, 'Tu nombre, comité y foto solo los ve el comité. Tu correo solo lo ves tú.'),
            form,
            el('h3', {}, 'Equipo'),
            equipo,
            limpieza,
            yo.rol === 'coordinador' && boton('Ver bitácora de cambios', verBitacora),
            el('h3', {}, 'Tus datos'),
            el('div', { class: 'fila' }, boton('Descargar mis datos', descargarDatos), boton('Borrar mi cuenta', verBorrarCuenta, 'peligro')),
            boton('Cerrar sesión', P.salir, 'enlace')
        );

        const { data, error } = await P.db.from('miembros').select('*').order('nombre');
        if (!P.sigueEn(vista)) return;
        if (error) return equipo.replaceChildren(aviso('No se pudo cargar el equipo.', 'error'));

        const fotos = await firmarFotos(data);
        if (!P.sigueEn(vista)) return;
        ponerFoto(avatarPropio, fotos[yo.foto_path]);
        equipo.replaceChildren(...data.map(m => filaMiembro(m, yo, fotos[m.foto_path])));
        if (yo.rol === 'coordinador') ofrecerLimpieza(limpieza);
    };

    // Fotos que se subieron sin terminar el reporte, o que quedaron de una cuenta borrada.
    async function ofrecerLimpieza(nodo) {
        const { data, error } = await P.db.rpc('fotos_sin_uso');
        if (error || !data.length) return;
        const cuantas = data.length === 1 ? '1 foto que ya no usa nadie' : `${data.length} fotos que ya no usa nadie`;
        const borrar = boton('Borrarlas', () => P.conEspera(borrar, async () => {
            for (const bucket of ['reportes', 'perfiles']) {
                const rutas = data.filter(f => f.bucket === bucket).map(f => f.ruta);
                if (!rutas.length) continue;
                const { error: fallo } = await P.db.storage.from(bucket).remove(rutas);
                if (fallo) return window.alert('No se pudieron borrar todas. Intenta de nuevo.');
            }
            P.verPerfil('Fotos sin uso borradas.');
        }), 'peligro');
        nodo.replaceChildren(el('h3', {}, 'Limpieza'), el('p', { class: 'nota' }, `Hay ${cuantas}: reportes sin terminar o cuentas borradas.`), borrar);
    }

    function avatar(miembro, clase = '') {
        const iniciales = miembro.nombre.trim().split(/\s+/).slice(0, 2).map(p => [...p][0].toUpperCase()).join('');
        return el('div', { class: `avatar ${clase}`, 'aria-hidden': 'true' }, iniciales);
    }

    function ponerFoto(nodo, url) {
        if (url) nodo.replaceChildren(el('img', { src: url, alt: '' }));
    }

    async function firmarFotos(miembros) {
        const rutas = miembros.map(m => m.foto_path).filter(Boolean);
        if (!rutas.length) return {};
        const { data } = await P.db.storage.from('perfiles').createSignedUrls(rutas, 600);
        return Object.fromEntries((data || []).filter(f => f.signedUrl).map(f => [f.path, f.signedUrl]));
    }

    async function cambiarFoto(yo, archivo) {
        let ruta = null;
        if (archivo) {
            let foto;
            try {
                foto = await P.reducirFoto(archivo, { lado: 320, cuadrada: true });
            } catch (e) {
                return window.alert('No se pudo abrir esa imagen. Prueba con otra.');
            }
            ruta = `${yo.usuario_id}/${crypto.randomUUID()}.jpg`;
            const { error } = await P.db.storage.from('perfiles').upload(ruta, foto, { contentType: 'image/jpeg' });
            if (error) return window.alert('No se pudo subir la foto. Intenta de nuevo.');
        }

        const { error } = await P.db.from('miembros').update({ foto_path: ruta }).eq('usuario_id', yo.usuario_id);
        const sobrante = error ? ruta : yo.foto_path;
        if (sobrante) await P.db.storage.from('perfiles').remove([sobrante]);
        if (error) return window.alert(P.mensajeError(error));
        P.verPerfil(archivo ? 'Foto actualizada.' : 'Foto eliminada.');
    }

    // ---------- Equipo ----------

    function filaMiembro(miembro, yo, url) {
        const imagen = avatar(miembro);
        ponerFoto(imagen, url);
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
                if (miembro.foto_path) await P.db.storage.from('perfiles').remove([miembro.foto_path]);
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
            el('p', { class: 'nota' }, `${b.autor || 'Cuenta que ya no está, o cambio hecho desde Supabase'} · ${new Date(b.momento).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Hermosillo' })}`))));
    }

    // ---------- Datos propios ----------

    async function descargarDatos() {
        const { data, error } = await P.db.rpc('mis_datos');
        if (error) return window.alert(P.mensajeError(error));
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        el('a', { href: url, download: 'mis_datos_hermosillo_verde.json' }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // Forma y hora en que se inició esta sesión, según el propio token.
    async function accesoActual() {
        const { data } = await P.db.auth.getSession();
        try {
            const parte = data.session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const accesos = JSON.parse(atob(parte)).amr || [];
            const oauth = accesos.find(a => a.method === 'oauth');
            return { google: Boolean(oauth), reciente: Boolean(oauth) && Date.now() / 1000 - oauth.timestamp < 540 };
        } catch (e) {
            return { google: false, reciente: false };
        }
    }

    // Si la persona fue a Google para confirmar el borrado, la regresa a esa pantalla.
    P.alVolverDeGoogle = function () {
        const pendiente = window.sessionStorage.getItem(MARCA_BORRAR) === P.usuario.id;
        window.sessionStorage.removeItem(MARCA_BORRAR);
        if (pendiente && P.miembro) verBorrarCuenta();
        return Boolean(pendiente && P.miembro);
    };

    async function borrarCuenta(estado) {
        const foto = P.miembro.foto_path;
        const { error } = await P.db.rpc('borrar_mi_cuenta');
        if (error) return estado.replaceChildren(aviso(P.mensajeError(error), 'error'));
        if (foto) await P.db.storage.from('perfiles').remove([foto]);
        await P.db.auth.signOut({ scope: 'local' });
        await P.recargarMiembro();
        P.verLista('Tu cuenta y tu perfil se borraron.');
    }

    async function verBorrarCuenta() {
        const estado = el('div');
        const acceso = await accesoActual();
        const explicacion = el('p', { class: 'nota' }, `Cuenta: ${P.usuario.email}. Se borran tu acceso, tu nombre, tu comité y tu foto. Los sitios y conteos que registraste se quedan, sin tu nombre. No se puede deshacer.`);

        if (acceso.google) {
            const confirmar = acceso.reciente
                ? boton('Borrar mi cuenta para siempre', () => P.conEspera(confirmar, () => borrarCuenta(estado)), 'peligro')
                : boton('Confirmar con Google', () => P.conEspera(confirmar, async () => {
                    window.sessionStorage.setItem(MARCA_BORRAR, P.usuario.id);
                    const fallo = await P.entrarConGoogle(P.usuario.email);
                    if (fallo) {
                        window.sessionStorage.removeItem(MARCA_BORRAR);
                        estado.replaceChildren(aviso(fallo, 'error'));
                    }
                }));
            P.pintarCuenta(el('h2', {}, 'Borrar mi cuenta'), explicacion,
                !acceso.reciente && el('p', { class: 'nota' }, 'Primero confirma que eres tú.'),
                estado, el('div', { class: 'fila' }, confirmar, boton('Cancelar', () => P.verPerfil())));
            return;
        }

        const enviar = el('button', { type: 'submit', class: 'btn peligro' }, 'Borrar mi cuenta para siempre');
        const form = el('form', { onsubmit: evento => {
            evento.preventDefault();
            P.conEspera(enviar, async () => {
                // Volver a entrar deja en la sesión la hora en que se escribió la contraseña; la base la exige.
                const acceso = await P.db.auth.signInWithPassword({ email: P.usuario.email, password: form.clave.value });
                if (acceso.error) {
                    return estado.replaceChildren(aviso(acceso.error.status === 400
                        ? 'La contraseña no es correcta.' : P.mensajeError(acceso.error), 'error'));
                }
                await borrarCuenta(estado);
            });
        } },
            campo('Escribe tu contraseña para confirmar', { name: 'clave', type: 'password', required: true, autocomplete: 'current-password' }),
            estado,
            el('div', { class: 'fila' }, enviar, boton('Cancelar', () => P.verPerfil())));

        P.pintarCuenta(el('h2', {}, 'Borrar mi cuenta'), explicacion, form);
    }
})();
