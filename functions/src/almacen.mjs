// Todo lo que se hace con S3. Recibe el cliente ya creado, así las pruebas pueden usar un S3 simulado.
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { TIPO } from './reglas.mjs';

const LOTE = 1000; // S3 entrega y borra de mil en mil

export function crearAlmacen({ s3, bucket }) {
    return {
        // El formulario firmado fija la ruta exacta, el tipo y el tamaño: S3 rechaza cualquier otra cosa.
        async firmarSubida({ clave, maximo, segundos }) {
            const { url, fields } = await createPresignedPost(s3, {
                Bucket: bucket,
                Key: clave,
                Expires: segundos,
                Fields: { 'Content-Type': TIPO },
                Conditions: [['content-length-range', 1, maximo], ['eq', '$Content-Type', TIPO]]
            });
            return { url, campos: fields };
        },

        firmarLectura({ clave, segundos }) {
            return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: clave, ResponseContentType: TIPO }), { expiresIn: segundos });
        },

        // S3 devuelve hasta 1000 archivos por página: se piden todas. Cada página trae las claves que cumplen
        // "modificado antes de antesDe" (si se da) y cuántos archivos tenía en total.
        async *paginas(prefijo, { antesDe } = {}) {
            let continuar;
            do {
                const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefijo, ContinuationToken: continuar }));
                const objetos = r.Contents ?? [];
                yield {
                    total: objetos.length,
                    claves: objetos.filter(o => o.Key && (!antesDe || (o.LastModified && o.LastModified < antesDe))).map(o => o.Key)
                };
                continuar = r.IsTruncated ? r.NextContinuationToken : undefined;
                if (r.IsTruncated && !continuar) throw new Error('S3 dijo que hay más páginas pero no dio cómo seguir');
            } while (continuar);
        },

        // Devuelve qué claves se borraron y cuáles no. Una clave que ya no existe cuenta como borrada.
        async borrar(claves) {
            const borradas = [];
            const fallidas = [];
            for (let i = 0; i < claves.length; i += LOTE) {
                const lote = claves.slice(i, i + LOTE);
                try {
                    const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: lote.map(Key => ({ Key })), Quiet: false } }));
                    const conError = new Set((r.Errors ?? []).map(e => e.Key));
                    for (const clave of lote) (conError.has(clave) ? fallidas : borradas).push(clave);
                } catch (e) {
                    fallidas.push(...lote);
                }
            }
            return { borradas, fallidas };
        }
    };
}
