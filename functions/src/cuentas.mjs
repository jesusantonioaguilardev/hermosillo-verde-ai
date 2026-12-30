// Comprobar la contraseña en el servidor y borrar la cuenta.
import { InvokeCommand } from '@aws-sdk/client-lambda';

// Inicia sesión con el correo de la sesión que pide y la contraseña recibida, comprueba que sea la misma cuenta y
// cierra la sesión que abrió esta comprobación. Devuelve 'ok' o 'incorrecta'; lanza un error si el servicio falla.
export function crearVerificadorDeClave({ url, clave, fetch = globalThis.fetch }) {
    const cabeceras = { apikey: clave, 'content-type': 'application/json' };
    return async ({ correo, contrasena, idEsperado }) => {
        const r = await fetch(`${url}/auth/sign-in/email`, { method: 'POST', headers: cabeceras, body: JSON.stringify({ email: correo, password: contrasena }) });
        if (r.status === 400 || r.status === 401) return 'incorrecta';
        if (!r.ok) throw new Error(`El inicio de sesión respondió ${r.status}`);
        const cuerpo = await r.json();
        const cookie = (r.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
        if (cookie) {
            // Con la cookie y el origen del propio backend; un "Bearer" con el token de sesión lo rechaza la pasarela.
            await fetch(`${url}/auth/sign-out`, { method: 'POST', headers: { ...cabeceras, cookie, origin: new URL(url).origin }, body: '{}' })
                .catch(() => {}); // si no se puede cerrar, la sesión vence sola
        }
        return cuerpo?.user?.id === idEsperado ? 'ok' : 'incorrecta';
    };
}

// La única operación con permisos de administrador vive en otra función (eliminar-cuenta.mjs). Esta solo la invoca,
// con el id que ya verificó la base y la contraseña.
export function crearEliminadorPorLambda({ lambda, nombre }) {
    return async usuarioId => {
        const r = await lambda.send(new InvokeCommand({ FunctionName: nombre, InvocationType: 'RequestResponse', Payload: JSON.stringify({ usuarioId }) }));
        const respuesta = r.Payload ? JSON.parse(Buffer.from(r.Payload).toString('utf8')) : null;
        if (r.FunctionError || !respuesta?.ok) throw new Error('No se pudo borrar la cuenta');
    };
}
