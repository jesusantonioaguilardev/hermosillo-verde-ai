import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elegirAmbiente } from './ambiente.mjs';

const leer = ruta => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');

test('las pruebas que crean cuentas corren en local o en preview, nunca en producción', () => {
    assert.equal(elegirAmbiente([]).nube, false);
    for (const a of [['--env', 'preview'], ['--env=preview']]) assert.deepEqual(elegirAmbiente(a).sufijo, ['--env', 'preview']);
    for (const a of [['--env', 'production'], ['--env=production'], ['--env'], ['--env=']]) assert.throws(() => elegirAmbiente(a), /solo corren en local o en preview/);
});

test('la plantilla no reserva ejecuciones si la cuenta no lo permite, y nunca reserva 0 (dejaría la función apagada)', () => {
    const plantilla = leer('functions/template.yaml');
    assert.match(plantilla, /EjecucionesSimultaneas:\n    Type: Number\n    Default: 0\n    MinValue: 0/);
    assert.match(plantilla, /ConReserva: !Not \[!Equals \[!Ref EjecucionesSimultaneas, 0\]\]/);
    const reservas = [...plantilla.matchAll(/ReservedConcurrentExecutions: (.+)/g)].map(m => m[1]);
    assert.deepEqual(reservas, [
        '!If [ConReserva, !Ref EjecucionesSimultaneas, !Ref AWS::NoValue]',
        '!If [ConReserva, 2, !Ref AWS::NoValue]'
    ]);
});

test('lo que SAM escribe con el número de cuenta no se sube al repositorio', () => {
    const ignorados = leer('.gitignore').split(/\r?\n/);
    for (const ruta of ['functions/samconfig.toml', 'functions/.aws-sam/']) assert.ok(ignorados.includes(ruta), ruta);
});
