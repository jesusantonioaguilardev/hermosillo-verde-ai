// Entorno de pruebas locales: un S3 simulado (SeaweedFS en Docker), la función con sus piezas reales apuntando al
// backend local, y un servidor HTTP que imita la URL de la función Lambda, con su CORS exacto.
// El S3 simulado hace cumplir las políticas del POST firmado (tamaño, tipo, ruta, vencimiento), pero NO es AWS:
// el CORS del bucket, el cifrado, el bloqueo de acceso público y los permisos de IAM solo se comprueban en AWS.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
export { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3'; // para los scripts que viven fuera de functions/
import { crearAlmacen } from '../src/almacen.mjs';
import { crearAbridorDeBase } from '../src/base.mjs';
import { crearVerificadorDeClave } from '../src/cuentas.mjs';
import { crearEliminadorDirecto } from '../src/eliminar-cuenta.mjs';
import { crearManejador } from '../src/manejador.mjs';

const CONTENEDOR = 'hv-s3-prueba';

export async function iniciarS3Local({ bucket = 'hv-fotos-prueba', puerto = 8333 } = {}) {
    // Credenciales al azar, solo para este contenedor: viven en un archivo temporal que solo lee quien lo ejecuta.
    const acceso = `prueba${randomBytes(4).toString('hex')}`;
    const secreto = randomBytes(18).toString('base64url');
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-s3-'));
    const config = path.join(carpeta, 's3.json');
    fs.writeFileSync(config, JSON.stringify({ identities: [{ name: 'prueba', credentials: [{ accessKey: acceso, secretKey: secreto }], actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'] }] }), { mode: 0o600 });
    try { execFileSync('docker', ['rm', '-f', CONTENEDOR], { stdio: 'ignore' }); } catch (e) { /* no existía */ }
    execFileSync('docker', ['run', '-d', '--name', CONTENEDOR, '-p', `127.0.0.1:${puerto}:8333`, '-v', `${config}:/etc/s3.json:ro`, 'chrislusf/seaweedfs:latest', 'server', '-s3', '-s3.config=/etc/s3.json', '-dir=/data'], { stdio: 'ignore' });
    const url = `http://localhost:${puerto}`;
    const s3 = new S3Client({ endpoint: url, forcePathStyle: true, region: 'us-east-1', credentials: { accessKeyId: acceso, secretAccessKey: secreto } });
    for (let intento = 0; ; intento++) {
        try { await s3.send(new CreateBucketCommand({ Bucket: bucket })); break; } catch (e) {
            if (e.name === 'BucketAlreadyOwnedByYou') break;
            if (intento > 60) throw new Error(`El S3 simulado no arrancó: ${e.name}`);
            await new Promise(r => setTimeout(r, 1000));
        }
    }
    return {
        s3, bucket, url, urlBucket: `${url}/${bucket}`,
        parar() { try { execFileSync('docker', ['rm', '-f', CONTENEDOR], { stdio: 'ignore' }); } catch (e) { /* ya no estaba */ } fs.rmSync(carpeta, { recursive: true, force: true }); }
    };
}

// El manejador con las piezas reales (SDK de Amplify, S3, comprobación de contraseña, borrado de cuentas), contra el backend local.
export function crearManejadorLocal({ s3, bucket, backend = 'http://localhost:3001', clave = 'hpk_v1.local', envolver = x => x, ...opciones }) {
    const eliminar = crearEliminadorDirecto({ url: backend });
    return crearManejador({
        almacen: envolver(crearAlmacen({ s3, bucket })),
        abrirBase: crearAbridorDeBase({ url: backend, clave }),
        verificarClave: crearVerificadorDeClave({ url: backend, clave }),
        eliminarCuenta: async id => { const r = await eliminar({ usuarioId: id }); if (!r.ok) throw new Error(r.motivo); },
        registrar: () => {},
        ...opciones
    });
}

// Imita la URL de función de Lambda: JSON por POST, y CORS solo para el origen exacto de la página.
export function servirFuncion({ manejador, puerto = 3002, origen = 'http://localhost:8080' }) {
    const cors = (req, res) => {
        if (req.headers.origin === origen) {
            res.setHeader('access-control-allow-origin', origen);
            res.setHeader('vary', 'origin');
        }
    };
    const servidor = http.createServer(async (req, res) => {
        cors(req, res);
        if (req.method === 'OPTIONS') {
            if (req.headers.origin !== origen) { res.writeHead(403); return res.end(); }
            res.writeHead(204, { 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '300' });
            return res.end();
        }
        const trozos = [];
        for await (const t of req) trozos.push(t);
        const respuesta = await manejador({
            rawPath: req.url.split('?')[0],
            headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), String(v)])),
            requestContext: { http: { method: req.method } },
            body: Buffer.concat(trozos).toString('utf8'),
            isBase64Encoded: false
        });
        res.writeHead(respuesta.statusCode, respuesta.headers);
        res.end(respuesta.body);
    });
    servidor.keepAliveTimeout = 65_000; // sin esto, una conexión inactiva se cierra justo cuando el cliente la reutiliza
    return new Promise(resolver => servidor.listen(puerto, '127.0.0.1', () => resolver({
        url: `http://localhost:${puerto}`,
        parar: () => new Promise(r => { servidor.closeAllConnections(); servidor.close(r); })
    })));
}
