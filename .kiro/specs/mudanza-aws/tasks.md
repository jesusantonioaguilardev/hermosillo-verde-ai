# Tareas

Orden obligatorio. **[PERSONA]** marca lo que hace quien coordina: detente, da instrucciones concretas y espera su respuesta. Al cerrar cada fase, detente con un resumen de lo probado y lo no probado.

- [x] 1. Preparar el trabajo
  - [x] 1.1 Leer `design.md`, `supabase/schema.sql`, `js/sitios.js`, `js/perfil.js`, `js/config.js`, `tests/` y `amplify.jsonc`
  - [x] 1.2 Trabajar en una copia nueva del repositorio en WSL (`~/hermosillo-verde-ai`), no en la carpeta de Windows (allí `git status` muestra cambios solo de fin de línea). Confirmar que en la copia `git status` solo muestra sin rastrear `.kiro/`, y que las pruebas pasan antes de cambiar nada (32 de 32, Node 22)
  - [x] 1.3 Instalar AWS CLI v2 en WSL, solo para el usuario (`~/.local/aws-cli`, `~/.local/bin`), y tener Docker en marcha. Comprobar con `aws amplifygen3 help` y `docker info`. Ya no es tarea de la persona
  - [x] 1.4 Crear la rama `aws-datos` desde `master` actualizado y subirla. Cada fase sale de `aws-datos` y su pull request apunta a `aws-datos`, no a `master`
  - [x] 1.5 Agregar `.kiro` a `.vercelignore`. La carpeta `.kiro/` sí se sube a `aws-datos` para conservar el avance; revisar antes de cada commit que no tenga correos, cuentas, ARN ni claves
  - _Requisitos: 4.1_

- [x] 2. Base de datos y permisos (primer pull request)
  - [x] 2.1 Agregar el backend local con `aws amplifygen3 local backend add`. Este comando reescribe `amplify.jsonc`: restaurar su comentario y comprobar que el bloque `deploy` no cambió. Ignorar en git `.secrets/` y `amplify.local.json`
  - [x] 2.2 Resolver con pruebas pequeñas los "Puntos por comprobar" 1 a 4 de `design.md` y anotar ahí el resultado
  - [x] 2.3 Escribir la migración de tablas, funciones, triggers, grants y políticas
  - [x] 2.4 Adaptar `tests/base.mjs` y las pruebas para correr las migraciones. Conservar cada caso de permiso que existe hoy
  - [x] 2.5 Agregar pruebas: el último coordinador no se puede borrar, y las reglas de fotos
  - [x] 2.6 Probar los permisos por la Data API local como visitante, cuenta sin alta, miembro y coordinador
  - [x] 2.7 Correr las pruebas y abrir el pull request. **Detenerse**
  - _Requisitos: 1.1 a 1.9, 3.2 a 3.6_

- [x] 3. Página y cuentas (segundo pull request)
  - [x] 3.1 Empaquetar el SDK del navegador en `vendor/`
  - [x] 3.2 Crear el programa de compilación que genera `dist/` con la configuración y la CSP de cada ambiente
  - [x] 3.3 Configurar `backend.auth` según `design.md`
  - [x] 3.4 Cambiar las llamadas de `js/sitios.js` y `js/perfil.js`. Quitar el acceso con Google. Las fotos y el borrado de cuenta quedan ocultos hasta la fase 4 (en la 4.3 hay que volver a mostrarlos, y la frase "y foto" del perfil)
  - [x] 3.5 Agregar "Olvidé mi contraseña" y la pantalla para elegir una nueva
  - [x] 3.6 Adaptar los mensajes de error y el aviso de backend sin respuesta
  - [x] 3.7 Probar en el navegador contra el backend local, a 375 y 1366 px, sin errores en la consola
  - [x] 3.8 Correr las pruebas y abrir el pull request. **Detenerse**
  - _Requisitos: 2.1 a 2.4, 2.6, 4.2 a 4.4_

- [x] 4. Fotos y borrado de cuenta (tercer pull request)
  - [x] 4.1 Escribir `functions/template.yaml`: bucket privado, función, permisos mínimos y CORS exacto
  - [x] 4.2 Escribir la función con las operaciones de `design.md`, incluida `/limpiar` (solo coordinación) y la migración nueva que la apoya. Ver "Archivos sin registro"
  - [x] 4.3 Conectar la página: subir, ver y borrar fotos, y borrar la cuenta
  - [x] 4.4 Probar la función: sin sesión, con sesión ajena, con rutas ajenas, con archivos grandes y con otro tipo de archivo. Además: olvidar una foto sin borrar el archivo y confirmar que `/limpiar` la elimina, y que `/limpiar` rechaza a quien no es coordinación
  - [x] 4.5 Correr las pruebas y abrir el pull request. **Detenerse**
  - _Requisitos: 2.5, 3.1 a 3.6_

- [ ] 5. Ensayo en el ambiente `preview` de AWS
  - [x] 5.1 Decir a la persona qué se va a crear y cuánto puede costar. **[PERSONA]** Aprobar, iniciar sesión con `aws login`, crear una alerta de presupuesto y desactivar las vistas previas de forks
  - [x] 5.2 Crear el backend y publicar `aws-datos` en `preview`, con el orden de `design.md`
  - [x] 5.3 **[PERSONA]** Instalar AWS SAM CLI. Después, desplegar la función de `preview` y volver a publicar la página
  - [x] 5.4 Correr `aws amplifygen3 db lint --env preview --level error`
  - [x] 5.5 Repetir en `preview` las pruebas de permisos y de fotos con cuentas de prueba, y borrarlas al terminar
  - [ ] 5.6 **[PERSONA]** Probar el correo para elegir contraseña y recorrer la página. **Detenerse**
  - [ ] 5.7 Borrar la cuenta de coordinación de prueba cuando exista la real, y las bases sobrantes de `preview` (una por rama de git), con aprobación
  - _Requisitos: todos los de 1 a 4_

- [ ] 6. Cambio final (pull request de `aws-datos` a `master`)
  - [ ] 6.0 Revisar si hay una versión del SDK de AWS con better-auth 1.7.16 o superior (aviso GHSA-q747-mqgr-4gh7, teléfonos; no los usamos). Ver "Dependencias con avisos de seguridad" en `design.md`. No usar `npm audit fix --force`
  - [ ] 6.1 **[PERSONA]** Confirmar en Supabase que no hay sitios, conteos, reportes, cuentas ni fotos que conservar. Si los hay, detenerse y proponer cómo migrarlos
  - [x] 6.2 Cambiar `vercel.json` para redirigir a AWS y actualizar `js/redirigir.js`, `README.md`, `privacidad.html` y las demás direcciones
  - [x] 6.3 Reemplazar `supabase/` por la guía de administración en AWS: dar de alta, quitar, respaldar y reactivar el backend
  - [ ] 6.4 **[PERSONA]** Elegir plan (Basic o Pro) y aprobar el cambio
  - [ ] 6.5 Fusionar solo con esa aprobación, publicar producción y desplegar su función
  - [ ] 6.6 **[PERSONA]** Crear la primera cuenta de coordinación con la guía
  - [ ] 6.7 Repetir las comprobaciones en producción y revisar que la dirección de Vercel lleve a AWS, también con `/?reportar=<id>`
  - _Requisitos: 5.1 a 5.3_

- [ ] 7. Cierre, cuando la persona confirme que todo funciona
  - [ ] 7.1 **[PERSONA]** Descargar un respaldo y pausar Supabase. No borrar el proyecto en este paso
  - [ ] 7.2 Rehacer las imágenes y códigos QR de `promocion/` con la dirección nueva, si la persona lo pide
  - _Requisitos: 5.3_
