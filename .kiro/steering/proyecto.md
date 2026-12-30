---
inclusion: always
---
# Hermosillo Verde: contexto y reglas

Página pública para decidir dónde plantar árboles en Hermosillo y dar seguimiento a lo plantado. Tiene un mapa de 639 colonias con calor y árboles faltantes, sitios de plantación, conteos de supervivencia, reportes vecinales con foto y perfiles del comité.

Habla, comenta el código y escribe commits, issues y pull requests en español sencillo. Quien coordina el proyecto no es especialista: explica cada paso que le toque con instrucciones concretas.

## Código
- HTML, CSS y JavaScript sin framework ni TypeScript. No propongas migrar a React, Next.js o Vite.
- Las librerías del navegador viven en `vendor/<nombre>-<versión>/`, dentro del repositorio. Nada se carga desde un CDN.
- Los nombres de variables, funciones, tablas y columnas están en español. Sigue el estilo del archivo que edites.
- Cambia solo lo necesario. Sin capas de compatibilidad, abstracciones ni funciones que nadie pidió.
- Los textos que escriben las personas entran con `el()` (`js/sitios.js`), como texto. Nunca uses `innerHTML` con ellos.
- La política de contenido (CSP) es estricta: sin scripts ni estilos en línea, sin `eval`, sin comodines.

## Seguridad: cero fuga de información
- Los permisos viven en PostgreSQL (RLS, grants por columna, funciones). El navegador y las funciones Lambda nunca son la única barrera.
- Nunca desactives RLS, uses `using (true)` en datos privados ni uses `service_role` para resolver un error de permisos.
- Nunca pidas, muestres, guardes en archivos ni subas contraseñas, credenciales de AWS, `service_role`, `sb_secret_`, secretos de Google ni enlaces de correo. Si necesitas uno, la persona lo escribe directamente en su terminal o consola.
- La URL del backend y la clave publicable (`publishable key`) sí son públicas.
- El repositorio es público: no subas correos, números de cuenta de AWS, ARN completos ni datos de personas.
- El registro de cuentas está cerrado: se entra solo por invitación.

## Git
- `master` se publica solo en dos lugares: AWS Amplify (producción) y Vercel. Vercel sirve la raíz del repositorio tal cual, sin compilar.
- Un issue y un pull request por fase. **Nunca fusiones, ni hagas push a `master`, sin que la persona lo apruebe en ese momento.**
- No borres ni subas `hermosillo-verde-ai-colonias/` ni `promocion/`: son archivos locales de la persona.
- Agrega archivos por su nombre; no uses `git add .` ni `git add -A`.

## Antes de decir que algo está listo
- Corre las pruebas (`cd tests && npm ci && npm test`) y prueba el cambio en el navegador.
- Di con claridad qué no probaste. No des por hecho algo que no verificaste.
