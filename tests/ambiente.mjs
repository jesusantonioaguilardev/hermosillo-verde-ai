// En qué backend corren las pruebas por red (tests/api-local.mjs y functions/test/nube.mjs). No es un archivo de pruebas.
//   sin opciones      la pila local: "aws amplifygen3 local ...", con la dirección de amplify.local.json
//   --env preview     el backend de preview en AWS: "aws amplifygen3 ... --env preview" (pide haber entrado con "aws login")
// Nunca production: estas pruebas crean cuentas y datos. Se corren desde la raíz del repositorio.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// Convierte los argumentos en { nube, prefijo, sufijo }. Rechaza cualquier ambiente que no sea preview.
export function elegirAmbiente(argumentos) {
    const i = argumentos.findIndex(a => a === '--env' || a.startsWith('--env='));
    if (i < 0) return { nube: false, prefijo: ['amplifygen3', 'local'], sufijo: [] };
    const nombre = argumentos[i].includes('=') ? argumentos[i].split('=')[1] : argumentos[i + 1];
    if (nombre !== 'preview') throw new Error(`Estas pruebas solo corren en local o en preview, no en "${nombre ?? ''}": crean cuentas y datos.`);
    return { nube: true, prefijo: ['amplifygen3'], sufijo: ['--env', 'preview'] };
}

export function conectar(argumentos = process.argv.slice(2)) {
    const { nube, prefijo, sufijo } = elegirAmbiente(argumentos);
    const aws = (args, input) => execFileSync('aws', [...prefijo, ...args, ...sufijo, '--output', 'json'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    if (!nube) {
        const { endpoint } = JSON.parse(fs.readFileSync('amplify.local.json', 'utf8')).local;
        return { nube, aws, url: endpoint, clave: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? 'hpk_v1.local' };
    }
    const info = JSON.parse(aws(['backend', 'info']));
    if (!info.BackendUrl || !info.PublishableKey) throw new Error('El backend de preview no existe o todavía no está listo.');
    // Preview tiene una base por cada rama de git: se apunta a la que usa el ambiente, o el CLI preguntaría cuál.
    if (!info.BranchArn?.includes('/environment/preview/')) throw new Error('La rama del backend no es de preview.');
    const enRama = (args, input) => execFileSync('aws', [...prefijo, ...args, '--branch-arn', info.BranchArn, '--output', 'json'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    return { nube, aws: enRama, url: info.BackendUrl.replace(/\/+$/, ''), clave: info.PublishableKey };
}

// Borra las cuentas que creó una prueba. Quien coordina va al final. Devuelve los correos que no se pudieron borrar:
// la base no deja borrar a la única persona que coordina, así que esa cuenta queda hasta que exista otra.
export function borrarCuentas(aws, correos) {
    return correos.filter(correo => {
        try { aws(['backend', 'user', 'delete', '--email', correo, '--yes']); return false; } catch (e) { return true; }
    });
}
