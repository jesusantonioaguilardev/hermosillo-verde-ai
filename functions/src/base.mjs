// Acceso a la base de datos del backend. La función llama a la base COMO QUIEN HIZO LA PETICIÓN: reenvía su token,
// o usa solo la clave publicable si es visitante. Así las reglas de PostgreSQL (RLS, grants y funciones) siguen
// siendo la única barrera. Nunca se usa service_role para leer o autorizar fotos.
import { createClient } from '@aws-amplifygen3/backend-client-js';

export function crearAbridorDeBase({ url, clave }) {
    return token => {
        const cliente = createClient(url, clave, token ? { webTokenProvider: () => token } : {});
        return {
            rpc: (nombre, argumentos) => cliente.rpc(nombre, argumentos),
            // Lo puede leer cualquier miembro (la política "ver perfiles del comite").
            coordinadoresExcepto: id => cliente.from('miembros').select('usuario_id').eq('rol', 'coordinador').neq('usuario_id', id)
        };
    };
}
