// Deja corriendo el S3 simulado y la función de fotos para probar la página en un navegador.
//   node functions/test/servidor-local.mjs        (con la pila local en marcha: aws amplifygen3 local run)
// Imprime las variables para compilar la página. Ctrl+C lo detiene y borra el contenedor.
import { crearManejadorLocal, iniciarS3Local, servirFuncion } from './entorno-local.mjs';

const origen = process.env.ORIGEN_PAGINA ?? 'http://localhost:8080';
const s3 = await iniciarS3Local();
const funcion = await servirFuncion({ manejador: crearManejadorLocal({ s3: s3.s3, bucket: s3.bucket }), origen });
console.log(`Listo. FOTOS_URL=${funcion.url} FOTOS_BUCKET_URL=${s3.urlBucket} (la página en ${origen})`);
const parar = async () => { await funcion.parar(); s3.parar(); process.exit(0); };
process.on('SIGINT', parar);
process.on('SIGTERM', parar);
