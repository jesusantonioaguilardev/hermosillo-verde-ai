// Punto de entrada de la función de fotos en AWS Lambda (URL de función). Las variables las pone template.yaml.
import { S3Client } from '@aws-sdk/client-s3';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { crearAlmacen } from './almacen.mjs';
import { crearAbridorDeBase } from './base.mjs';
import { crearEliminadorPorLambda, crearVerificadorDeClave } from './cuentas.mjs';
import { crearManejador } from './manejador.mjs';

const { BUCKET, AMPLIFY_BACKEND_URL: url, AMPLIFY_BACKEND_PUBLISHABLE_KEY: clave, FUNCION_ELIMINAR_CUENTA: eliminar } = process.env;
for (const [nombre, valor] of Object.entries({ BUCKET, AMPLIFY_BACKEND_URL: url, AMPLIFY_BACKEND_PUBLISHABLE_KEY: clave, FUNCION_ELIMINAR_CUENTA: eliminar })) {
    if (!valor) throw new Error(`Falta la variable ${nombre}`);
}

export const handler = crearManejador({
    almacen: crearAlmacen({ s3: new S3Client({}), bucket: BUCKET }),
    abrirBase: crearAbridorDeBase({ url, clave }),
    verificarClave: crearVerificadorDeClave({ url, clave }),
    eliminarCuenta: crearEliminadorPorLambda({ lambda: new LambdaClient({}), nombre: eliminar })
});
