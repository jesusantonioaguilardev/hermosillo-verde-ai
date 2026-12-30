import test from 'node:test';
import assert from 'node:assert/strict';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { crearAlmacen } from '../src/almacen.mjs';

// Un cliente real, solo para firmar (la firma es local y no sale a la red), con credenciales de mentira.
const firmante = () => new S3Client({ region: 'us-east-2', credentials: { accessKeyId: 'PRUEBA-LOCAL', secretAccessKey: 'no-es-un-secreto' } });
const CLAVE = 'reportes/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg';

test('el POST firmado fija la ruta exacta, el tipo image/jpeg y el tamaño máximo, y vence a los 5 minutos', async () => {
    const { url, campos } = await crearAlmacen({ s3: firmante(), bucket: 'bucket-de-prueba' }).firmarSubida({ clave: CLAVE, maximo: 1_048_576, segundos: 300 });
    assert.match(url, /^https:\/\/bucket-de-prueba\.s3\.us-east-2\.amazonaws\.com\/?$/);
    assert.equal(campos.key, CLAVE);
    assert.equal(campos['Content-Type'], 'image/jpeg');
    const politica = JSON.parse(Buffer.from(campos.Policy, 'base64').toString('utf8'));
    const condiciones = JSON.stringify(politica.conditions);
    assert.ok(condiciones.includes('["content-length-range",1,1048576]'), condiciones);
    assert.ok(condiciones.includes('["eq","$Content-Type","image/jpeg"]'), condiciones);
    assert.ok(condiciones.includes(`{"key":"${CLAVE}"}`), 'la ruta exacta, no un prefijo');
    assert.ok(!condiciones.includes('starts-with'), 'ninguna condición abierta');
    assert.ok(!condiciones.includes('acl'));
    const segundos = (Date.parse(politica.expiration) - Date.now()) / 1000;
    assert.ok(segundos > 280 && segundos <= 301, `vence en ${segundos} s`);
});

test('el límite de tamaño depende de la carpeta que decide el manejador', async () => {
    const { campos } = await crearAlmacen({ s3: firmante(), bucket: 'b' }).firmarSubida({ clave: 'perfiles/x/y.jpg', maximo: 204_800, segundos: 300 });
    assert.ok(JSON.stringify(JSON.parse(Buffer.from(campos.Policy, 'base64').toString()).conditions).includes('["content-length-range",1,204800]'));
});

test('el enlace para ver una foto es de lectura, de esa ruta, y dura lo pedido', async () => {
    const almacen = crearAlmacen({ s3: firmante(), bucket: 'bucket-de-prueba' });
    for (const segundos of [3600, 600]) {
        const url = new URL(await almacen.firmarLectura({ clave: CLAVE, segundos }));
        assert.equal(url.pathname, `/${CLAVE}`);
        assert.equal(url.searchParams.get('X-Amz-Expires'), String(segundos));
        assert.equal(url.searchParams.get('response-content-type'), 'image/jpeg');
        assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host');
    }
});

function s3Falso(total, { desde = new Date('2026-01-01T00:00:00Z') } = {}) {
    const peticiones = [];
    return {
        peticiones,
        async send(comando) {
            peticiones.push(comando);
            if (comando instanceof ListObjectsV2Command) {
                const { Prefix, ContinuationToken } = comando.input;
                const inicio = ContinuationToken ? Number(ContinuationToken) : 0;
                const fin = Math.min(inicio + 1000, total);
                return {
                    Contents: Array.from({ length: fin - inicio }, (_, i) => ({ Key: `${Prefix}${inicio + i}.jpg`, LastModified: new Date(desde.getTime() + (inicio + i) * 1000) })),
                    IsTruncated: fin < total,
                    NextContinuationToken: fin < total ? String(fin) : undefined
                };
            }
            if (comando instanceof DeleteObjectsCommand) {
                const objetos = comando.input.Delete.Objects;
                assert.ok(objetos.length <= 1000, 'S3 no acepta más de 1000 por llamada');
                return { Deleted: objetos.map(o => ({ Key: o.Key })), Errors: objetos.filter(o => o.Key.endsWith('9.jpg') && comando.fallar).map(o => ({ Key: o.Key })) };
            }
            throw new Error('comando inesperado');
        }
    };
}

test('listar sigue las páginas de S3: 2500 archivos llegan en 3 páginas de 1000, 1000 y 500', async () => {
    const s3 = s3Falso(2500);
    const paginas = [];
    for await (const p of crearAlmacen({ s3, bucket: 'b' }).paginas('reportes/')) paginas.push(p);
    assert.deepEqual(paginas.map(p => p.total), [1000, 1000, 500]);
    assert.equal(paginas.flatMap(p => p.claves).length, 2500);
    assert.deepEqual(s3.peticiones.map(c => c.input.ContinuationToken), [undefined, '1000', '2000']);
    assert.ok(s3.peticiones.every(c => c.input.Prefix === 'reportes/'));
});

test('listar con antesDe deja fuera los archivos recientes, aunque cuenten en el total de la página', async () => {
    const s3 = s3Falso(10);
    const corte = new Date('2026-01-01T00:00:04Z'); // los archivos 0 a 3 son más viejos
    const [pagina] = await Array.fromAsync(crearAlmacen({ s3, bucket: 'b' }).paginas('p/', { antesDe: corte }));
    assert.equal(pagina.total, 10);
    assert.deepEqual(pagina.claves, ['p/0.jpg', 'p/1.jpg', 'p/2.jpg', 'p/3.jpg']);
});

test('si S3 dice que hay más páginas pero no dice cómo seguir, falla en lugar de dar una lista incompleta', async () => {
    const s3 = { send: async () => ({ Contents: [{ Key: 'a', LastModified: new Date(0) }], IsTruncated: true }) };
    await assert.rejects(Array.fromAsync(crearAlmacen({ s3, bucket: 'b' }).paginas('p/')), /más páginas/);
});

test('borrar parte las claves en lotes de 1000 y separa las que S3 no pudo borrar', async () => {
    const s3 = s3Falso(0);
    const claves = Array.from({ length: 2500 }, (_, i) => `reportes/${i}.jpg`);
    const r = await crearAlmacen({ s3, bucket: 'b' }).borrar(claves);
    assert.equal(r.borradas.length, 2500);
    assert.deepEqual(s3.peticiones.map(c => c.input.Delete.Objects.length), [1000, 1000, 500]);
    const conErrores = s3Falso(0);
    const original = conErrores.send;
    conErrores.send = async c => { const x = await original(c); return { ...x, Errors: [{ Key: 'reportes/9.jpg' }] }; };
    const parcial = await crearAlmacen({ s3: conErrores, bucket: 'b' }).borrar(['reportes/1.jpg', 'reportes/9.jpg']);
    assert.deepEqual(parcial, { borradas: ['reportes/1.jpg'], fallidas: ['reportes/9.jpg'] });
});

test('si una llamada de borrado se cae, todo el lote cuenta como no borrado', async () => {
    const s3 = { send: async () => { throw new Error('red caída'); } };
    const r = await crearAlmacen({ s3, bucket: 'b' }).borrar(['a', 'b']);
    assert.deepEqual(r, { borradas: [], fallidas: ['a', 'b'] });
});
