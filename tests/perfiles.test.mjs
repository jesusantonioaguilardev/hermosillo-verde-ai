import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, altaSitio, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const niega = async (quien, sql, motivo, opciones) => assert.match((await como(quien, sql, opciones)).error ?? 'SE PERMITIÓ', motivo);
const permite = async (quien, sql, opciones) => { const r = await como(quien, sql, opciones); assert.equal(r.error, undefined); return r; };
const PERMISO = /permission denied|row-level security/;

test('solo el comité ve los perfiles, sin correos', async () => {
    await niega(null, 'select * from miembros', PERMISO);
    assert.equal((await permite('extrano', 'select * from miembros')).filas.length, 0);
    const { filas } = await permite('ana', 'select * from miembros');
    assert.equal(filas.length, 3);
    assert.ok(!JSON.stringify(filas).includes('@'));
});

test('cada quien edita su perfil, menos el rol', async () => {
    assert.equal((await permite('ana', "update miembros set nombre = 'Ana', comite = 'Norte'")).cambios, 1);
    await niega('ana', "update miembros set rol = 'coordinador'", PERMISO);
    await niega('ana', `update miembros set usuario_id = '${ID.extrano}'`, PERMISO);
    await niega('ana', `update miembros set foto_path = '${ID.beto}/a.jpg'`, /miembros_foto_check/);
    await niega('ana', "select privado.alta_miembro('extrano@x.mx', 'x', 'coordinador')", PERMISO);
});

const SUBIR = "select autorizar_subida('perfiles') as ruta";
const SIN_PERMISO = /no tiene permiso/;

test('las fotos de perfil son privadas y propias', async () => {
    await niega(null, SUBIR, SIN_PERMISO);
    await niega('extrano', SUBIR, SIN_PERMISO);
    const ruta = (await permite('ana', SUBIR)).filas[0].ruta;
    assert.match(ruta, new RegExp(`^${ID.ana}/[0-9a-f-]{36}\\.jpg$`), 'la ruta la genera el servidor');
    await permite('ana', SUBIR);
    await permite('ana', SUBIR);
    await niega('ana', SUBIR, /3 fotos de perfil/);
    await permite('beto', SUBIR);
    const pedir = (quien, funcion) => permite(quien, `select * from ${funcion}('perfiles', array['${ruta}'])`);
    for (const quien of [null, 'extrano']) assert.equal((await pedir(quien, 'fotos_visibles')).filas.length, 0);
    for (const quien of ['ana', 'beto']) assert.equal((await pedir(quien, 'fotos_visibles')).filas.length, 1, `${quien} la ve`);
    await niega(null, `select * from fotos_borrables('perfiles', array['${ruta}'])`, PERMISO);
    assert.equal((await pedir('extrano', 'fotos_borrables')).filas.length, 0);
    assert.equal((await pedir('beto', 'fotos_borrables')).filas.length, 0, 'un miembro no borra la foto de otra persona');
    assert.equal((await pedir('ana', 'fotos_borrables')).filas.length, 1);
    assert.equal((await pedir('coord', 'fotos_borrables')).filas.length, 1);
    assert.equal((await pedir('beto', 'olvidar_fotos')).filas[0].olvidar_fotos, 0);
    assert.equal((await pedir('ana', 'olvidar_fotos')).filas[0].olvidar_fotos, 1);
    assert.ok((await db.query('select olvidada_en from privado.fotos where ruta = $1', [ruta])).rows[0].olvidada_en, 'el registro se queda, marcado como olvidado');
    assert.equal((await pedir('ana', 'fotos_visibles')).filas.length, 0, 'una foto olvidada ya no se ve');
    await permite('ana', SUBIR); // al olvidar una, hay lugar para otra
});

test('el perfil solo apunta a una foto registrada y propia', async () => {
    const registrada = (await db.query("select ruta from privado.fotos where ruta like $1 limit 1", [`${ID.ana}/%`])).rows[0].ruta;
    await niega('ana', `update miembros set foto_path = '${ID.ana}/sin-registrar.jpg' where usuario_id = '${ID.ana}'`, /miembros_foto_registrada/);
    await permite('ana', `update miembros set foto_path = '${registrada}' where usuario_id = '${ID.ana}'`);
    await permite('ana', "update miembros set foto_path = null where usuario_id = '" + ID.ana + "'");
});

test('mis_datos trae solo lo propio', async () => {
    await permite('ana', altaSitio());
    const datos = async quien => (await permite(quien, 'select mis_datos() as d')).filas[0].d;
    assert.equal((await datos('ana')).sitios_registrados.length, 1);
    assert.equal((await datos('ana')).correo, 'ana@x.mx');
    assert.equal((await datos('beto')).sitios_registrados.length, 0);
});

test('los roles los maneja coordinación y siempre queda alguien', async () => {
    for (const f of ['mis_datos()', `cambiar_rol('${ID.ana}', 'coordinador')`, `quitar_miembro('${ID.ana}')`]) {
        await niega(null, `select ${f}`, PERMISO);
    }
    await niega('ana', `select cambiar_rol('${ID.ana}', 'coordinador')`, /Solo un coordinador/);
    await niega('ana', `select quitar_miembro('${ID.beto}')`, /Solo un coordinador/);
    await niega('coord', `select cambiar_rol('${ID.coord}', 'comite')`, /al menos un coordinador/);
    await niega('coord', `select quitar_miembro('${ID.coord}')`, /al menos un coordinador/);
    await niega('coord', `select cambiar_rol('${ID.beto}', 'rey')`, /miembros_rol_check/);
    await permite('coord', `select cambiar_rol('${ID.beto}', 'coordinador')`);
});

test('al borrar una cuenta se conservan sus sitios sin autor y sus fotos quedan sin uso', async () => {
    const sitiosDeAna = (await db.query('select 1 from sitios where creado_por = $1', [ID.ana])).rows.length;
    assert.ok(sitiosDeAna > 0);
    const registrada = (await db.query("select ruta from privado.fotos where ruta like $1 limit 1", [`${ID.ana}/%`])).rows[0].ruta;
    await permite('ana', `update miembros set foto_path = '${registrada}' where usuario_id = '${ID.ana}'`);
    // La cuenta se borra desde el servidor (función Lambda), no con la sesión de la propia persona.
    await db.query('delete from auth."user" where id = $1', [ID.ana]);
    assert.equal((await db.query('select 1 from miembros where usuario_id = $1', [ID.ana])).rows.length, 0);
    assert.equal((await db.query('select 1 from sitios where creado_por is null')).rows.length, sitiosDeAna);
    assert.ok((await db.query('select olvidada_en from privado.fotos where ruta = $1', [registrada])).rows[0].olvidada_en, 'sus fotos de perfil quedan olvidadas');
    await db.query("update privado.fotos set creado_en = now() - interval '2 hours'");
    assert.ok(!(await permite('coord', 'select * from fotos_sin_uso()')).filas.some(f => f.ruta === registrada), 'ya no es una foto vigente');
    assert.deepEqual((await permite('coord', `select * from fotos_sin_registro('perfiles', array['${registrada}'])`)).filas, [{ ruta: registrada }], 'el archivo se limpia con /limpiar');
    await niega('beto', 'select borrar_mi_cuenta()', /does not exist/);
});

test('quien sale del comité pierde el acceso al instante', async () => {
    await permite('coord', `select quitar_miembro('${ID.beto}')`);
    assert.equal((await permite('beto', 'select * from miembros')).filas.length, 0);
    await niega('beto', altaSitio(), PERMISO);
});
