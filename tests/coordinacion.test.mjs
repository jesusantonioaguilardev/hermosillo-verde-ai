import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, nuevaBase } from './base.mjs';

const { db, como } = await nuevaBase();
const hay = async id => (await db.query('select 1 from miembros where usuario_id = $1', [id])).rows.length === 1;
const cuenta = async id => (await db.query('select 1 from auth."user" where id = $1', [id])).rows.length === 1;
const AL_MENOS = /al menos un coordinador/;

test('la última persona en coordinación no se borra, ni al borrar su cuenta', async () => {
    await assert.rejects(db.query('delete from auth."user" where id = $1', [ID.coord]), AL_MENOS);
    await assert.rejects(db.query('delete from miembros where usuario_id = $1', [ID.coord]), AL_MENOS);
    assert.ok(await cuenta(ID.coord) && await hay(ID.coord), 'la cuenta y su perfil siguen ahí');
    assert.match((await como('coord', `select quitar_miembro('${ID.coord}')`)).error, AL_MENOS);
    assert.match((await como('coord', `select cambiar_rol('${ID.coord}', 'comite')`)).error, AL_MENOS);
    assert.match((await como('coord', `delete from miembros where usuario_id = '${ID.coord}'`)).error, /permission denied/);
});

test('quien no es coordinador sí se puede borrar', async () => {
    await db.query('delete from auth."user" where id = $1', [ID.extrano]);
    await db.query('delete from auth."user" where id = $1', [ID.ana]);
    assert.ok(!await hay(ID.ana));
    assert.ok(await hay(ID.coord));
});

test('con dos coordinadores se puede borrar uno, pero nunca los dos a la vez', async () => {
    await db.query('select privado.alta_miembro($1, $2, $3)', ['beto@x.mx', 'beto', 'coordinador']);
    await assert.rejects(db.query('delete from auth."user" where id in ($1, $2)', [ID.coord, ID.beto]), AL_MENOS);
    assert.ok(await cuenta(ID.coord) && await cuenta(ID.beto), 'no se borró ninguna');
    await db.query('delete from auth."user" where id = $1', [ID.coord]);
    assert.ok(!await cuenta(ID.coord));
    await assert.rejects(db.query('delete from auth."user" where id = $1', [ID.beto]), AL_MENOS);
    assert.ok(await hay(ID.beto), 'queda uno');
});
