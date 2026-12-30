// Función aparte, sin URL pública: solo la puede invocar la función de fotos, y solo ella tiene permisos de
// administrador del backend (amplifygen3:Connect, limitado a la rama de su ambiente). No hace nada más que borrar una cuenta.
import { createServerAdmin } from '@aws-amplifygen3/auth-js/server';
import { FORMA_USUARIO } from './reglas.mjs';

export function crearEliminadorDirecto({ url, region, admin }) {
    admin ??= createServerAdmin({ baseUrl: `${url}/auth`, region });
    return async event => {
        const id = event?.usuarioId;
        if (typeof id !== 'string' || !FORMA_USUARIO.test(id)) return { ok: false, motivo: 'id no válido' };
        const { error } = await admin.deleteUser({ userId: id });
        return error ? { ok: false, motivo: 'el backend no la borró' } : { ok: true };
    };
}

let eliminador;
export const handler = event => {
    eliminador ??= crearEliminadorDirecto({ url: process.env.AMPLIFY_BACKEND_URL, region: process.env.AWS_REGION });
    return eliminador(event);
};
