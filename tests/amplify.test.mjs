import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// amplify.jsonc lleva comentarios con //, que JSON.parse no acepta.
const config = JSON.parse(readFileSync(new URL('../amplify.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));

test('las cuentas se crean solo por invitación, con contraseñas de 10 o más caracteres', () => {
    const auth = config.backend.auth;
    assert.equal(auth.emailAndPassword.enabled, true);
    assert.equal(auth.emailAndPassword.disableSignUp, true);
    assert.ok(auth.emailAndPassword.minPasswordLength >= 10);
    assert.equal(auth.appName, 'Hermosillo Verde');
});

test('no hay acceso con Google ni proveedores sociales, que abrirían el registro', () => {
    const auth = JSON.stringify(config.backend.auth);
    for (const palabra of ['socialProviders', 'google', 'genericOAuth', 'passkey', 'emailOtp', 'magicLink']) assert.ok(!auth.includes(palabra), palabra);
});

test('la configuración que se publica no confía en localhost', () => {
    assert.ok(!JSON.stringify(config).includes('localhost'), 'trustedOrigins de localhost es solo para probar en tu computadora');
});

test('la publicación compila con herramientas/construir.mjs y publica dist/', () => {
    assert.equal(config.deploy.build, 'node herramientas/construir.mjs');
    assert.equal(config.deploy.output_directory, 'dist');
});
