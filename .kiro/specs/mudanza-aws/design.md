# Diseño: datos, cuentas y fotos en AWS

Basado en la documentación de Amplify Gen 3 consultada el 29 de diciembre de 2026. El producto es nuevo: si algo no coincide con lo que ves, manda la [documentación oficial](https://docs.aws.amazon.com/amplify/latest/userguide/welcome.html). Cada página tiene versión en texto si cambias `.html` por `.md`.

**No confundir con Amplify Gen 2 ni con Amplify Hosting clásico.** Aquí no sirven `amplify.yml`, `customHttp.yml`, `ampx`, `defineBackend`, AppSync, DynamoDB ni `aws-amplify`. Los comandos son `aws amplifygen3 ...`.

## Situación actual

| Pieza | Hoy | Destino |
|---|---|---|
| Página | Amplify (`master` → producción) y Vercel (`master`, sin compilar) | Solo Amplify; Vercel redirige |
| Base de datos | Supabase, `supabase/schema.sql` | PostgreSQL 17 del backend de Amplify, `migrations/` |
| API | supabase-js 2.45.4 | Data API con `@aws-amplifygen3/backend-client-js` |
| Cuentas | Supabase Auth, registro cerrado | Auth de Amplify (Better Auth), registro cerrado |
| Fotos | Supabase Storage, 2 buckets privados | S3 privado y una función Lambda |

La página está en `index.html`, con `js/app.js` (mapa), `js/sitios.js` (sitios, sesión y reportes), `js/perfil.js` (perfil y equipo), `js/datos.js` (descargas) y `js/config.js` (direcciones y claves públicas). `js/sitios.js` crea el cliente y lo comparte como `Panel.db`.

## Decisiones

### Ramas: nada llega a `master` antes del cambio final
Vercel sirve la raíz de `master` sin compilar. Si el código nuevo entra a `master`, la página de Vercel se rompe. Todo se junta en `aws-datos` y llega a `master` en un solo pull request, el mismo que convierte a Vercel en redirección.

El ambiente `preview` crea una base distinta para cada rama de git que publica. El plan Basic permite 2 backends y 10 ramas de base, así que borra las ramas de base que ya no se usen, con aprobación.

### Base de datos: portar `schema.sql`, no rediseñarlo
Conserva tablas, columnas, límites, triggers, grants por columna, políticas y textos de error. Cambia solo esto:

| En Supabase | En Amplify |
|---|---|
| `auth.users (id)`, `uuid` | `auth."user"(id)`, `text` |
| `auth.uid()` devuelve `uuid` | Devuelve `text` |
| `miembros.usuario_id`, `sitios.creado_por`, `conteos.creado_por`, `bitacora.autor` en `uuid` | En `text` |
| `bitacora.registro uuid` | `text`: guarda ids de sitios (`uuid`) y de personas (`text`) |
| Parámetros `miembro uuid` y `excepto uuid` | `text` |
| `storage.objects`, `storage.buckets`, `storage.foldername` | No existen. Ver "Fotos" |
| `auth.jwt() -> 'amr'` | No está documentado; el borrado de cuenta cambia de diseño |
| `delete from auth.users` | No se puede desde SQL; lo hace la función Lambda |
| Un archivo que se vuelve a ejecutar | Migraciones que se aplican una vez y no se editan después |

Reglas de las migraciones:
- Créalas con `aws amplifygen3 local migration create --description "..."`. El nombre lleva 14 dígitos de fecha.
- Una migración aplicada en `preview` o producción no se edita, renombra ni borra: se corrige con otra nueva.
- Sin `COMMIT`. Sin `create role`. No toques los esquemas `auth` ni `amplify`. No se pueden crear triggers en `auth."user"`.
- Una tabla o función nueva no trae grants para `anon` ni `authenticated`. Aun así, conserva los `revoke` y `enable row level security` explícitos.
- Las funciones `security definer` llevan `set search_path = ''` y nombres completos.
- El esquema `privado` se conserva: la Data API solo expone `public`.

**Último coordinador:** además de la comprobación en `cambiar_rol` y `quitar_miembro`, agrega un trigger `before delete` en `miembros` que rechace borrar al último coordinador. Así también protege el borrado en cascada cuando se elimina la cuenta. Usa el mismo bloqueo que `privado.exigir_otro_coordinador`.

**Alta:** `privado.alta_miembro(correo, nombre, rol)` busca en `auth."user"` y se usa solo con `aws amplifygen3 db query`. No le des permiso a `anon` ni `authenticated`.

### Cuentas
En `amplify.jsonc`, dentro de `backend.auth`:

```jsonc
"auth": {
  "appName": "Hermosillo Verde",
  "emailAndPassword": {
    "enabled": true,
    "disableSignUp": true,
    "minPasswordLength": 10
  }
}
```

- Si escribes un bloque `auth`, reemplaza todos los valores de fábrica: `enabled: true` es indispensable.
- **No agregues Google.** Con un proveedor social, el backend crea una cuenta en el primer acceso aunque `disableSignUp` esté activo. Eso abriría el registro.
- Alta de una persona: crear la cuenta con `aws amplifygen3 backend user create --email-verified` y una contraseña al azar que nadie ve, darla de alta con `alta_miembro`, y pedirle que use "Olvidé mi contraseña".
- AWS envía el correo desde una dirección compartida, con un máximo aproximado de 100 al día. No hace falta Gmail ni SMTP.
- La pantalla de contraseña nueva recibe `?token=`. Usa `requestPasswordReset({ email, redirectTo })` y `resetPassword({ token, newPassword })`. Quita el token de la dirección con `history.replaceState` en cuanto lo leas.
- En la página publicada, el SDK guarda la sesión en el navegador (modo `token`). Fija `sessionStore: 'localStorage'` y `locale: 'es'`. Un script ajeno podría leer esa sesión, por eso la CSP debe seguir estricta.

### Cliente en el navegador
Equivalencias. Confirma los nombres en el [README del SDK](https://github.com/aws-amplifygen3/amplifygen3/blob/main/packages/client-sdk/js/README.md):

| supabase-js | SDK de Amplify |
|---|---|
| `createClient(url, anon)` | `createClient(url, publishableKey, { auth: { sessionStore, locale } })` |
| `db.from(...)`, `db.rpc(...)` | Igual; la API es compatible con PostgREST |
| `auth.signInWithPassword({ email, password })` | `auth.signIn.email({ email, password })` |
| `auth.getSession()` → `data.session.user` | `auth.getSession()` → `data.session?.user` |
| `auth.signOut()` | `auth.signOut()` |
| `auth.updateUser({ password })` tras invitación | `auth.resetPassword(...)` |
| `auth.signInWithOAuth` | Se quita |
| `storage.from(...)` | Llamadas a la función Lambda |

- El SDK es un paquete de npm. Empaquétalo una vez con esbuild como IIFE en `vendor/amplify-backend-<versión>/`, con versión fija, su licencia y una nota de cómo se generó. Comprueba que no use `eval`.
- No agregues un `package.json` en la raíz solo para esto: `amplify.jsonc` publica sin instalar dependencias.
- Quita `vendor/supabase-js-2.45.4/` cuando nada lo use.

Errores que cambian:
- Una inserción que rechaza la RLS da `409 WRITE_CONFLICT`, no `42501`. El mismo código cubre duplicados, antes `23505`. En el formulario de conteos conserva el mensaje de fecha repetida; en los demás, el de falta de permiso.
- Una actualización o borrado sin permiso termina sin error y cambia 0 filas. Donde importe, agrega `.select()` y revisa cuántas filas volvieron.
- El reporte de un visitante se inserta sin `.select()`: no puede leerlo hasta que se revise.

### Compilación, configuración y CSP por ambiente
Hoy la CSP aparece en `vercel.json` y en las tres páginas HTML, y `tests/cabeceras.test.mjs` comprueba que coincidan. Con AWS, la dirección del backend cambia en cada ambiente.

Crea `herramientas/construir.mjs`, en Node y sin dependencias. `amplify.jsonc` lo llama en `deploy.build`. Debe:
1. Crear `dist/` solo con los archivos públicos: `index.html`, `metodologia.html`, `privacidad.html`, `css`, `js`, `data` y `vendor`. Usa una lista de lo permitido, no de lo prohibido. (`img/` ya no existe: solo tenía el logotipo de Google.)
2. Leer `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` y `FOTOS_URL`, que son públicas, y escribir los valores en `dist/js/config.js`.
3. Escribir en el HTML de `dist/` la CSP con las direcciones exactas del backend, la función y el bucket.
4. Fallar con un mensaje claro si falta una variable o no es una URL `https://`. En local permite `http://localhost`.

Amplify no permite cabeceras propias en páginas estáticas, así que la CSP va en `<meta>`, antes del primer `<script>`. Conserva también `<meta name="referrer">` y el bloqueo de marcos de `js/redirigir.js`. Actualiza la prueba para revisar el resultado de la compilación.

**Hecho en la fase 3.** `herramientas/construir.mjs` exporta `politica()` y `construir()`. Los archivos del repositorio y `vercel.json` llevan `politica()` sin backend (solo OpenStreetMap y OpenWeatherMap), y la compilación la reemplaza por la del ambiente. `tests/cabeceras.test.mjs` revisa las dos cosas, además de los errores de compilación.
- `FOTOS_BUCKET_URL` es una variable opcional que no estaba en este diseño: sirve para que la fase 4 agregue la dirección exacta del bucket (para ver y subir fotos) a `img-src` y `connect-src`. Si no existe, la CSP no la incluye.
- `amplify.jsonc` llama `node herramientas/construir.mjs`. **Sin comprobar:** que el entorno de compilación de Amplify tenga Node. Se verá en la fase 5.
- Un backend desplegado ya confía en la dirección de su propio ambiente, así que `redirectTo` de "Olvidé mi contraseña" (`${location.origin}/`) funciona sin `trustedOrigins`. En local no hay servidor de desarrollo, y sin ese origen el backend rechaza la petición con `INVALID_REDIRECT_URL`. Para probar en el navegador, agrega **solo en tu copia, sin subirlo**, `"trustedOrigins": ["http://localhost:8080"]` dentro de `backend.auth`. `tests/amplify.test.mjs` impide subirlo por error.
- Un enlace de contraseña ya usado o vencido lo rechaza el propio backend, en una página suya en inglés (`/auth/callback/error?error=INVALID_TOKEN`), y no regresa a la nuestra. Hay que avisar a las personas del comité que, si ven esa página, pidan otro enlace con "Olvidé mi contraseña".
- El correo de restablecimiento llega con asunto en español ("Restablece tu contraseña") gracias a `locale: 'es'`.
- Si el backend no responde, la página muestra un aviso con "Reintentar" y el mapa de colonias sigue funcionando.

### Fotos
Amplify Gen 3 no tiene almacenamiento de archivos con reglas propias, y las páginas estáticas no tienen servidor. Se usa un bucket S3 privado y una función Lambda con URL propia, en `functions/`, desplegada con AWS SAM.

**PostgreSQL decide; la función solo firma.** Crea la tabla `privado.fotos` (`carpeta`, `ruta` única, `creado_en`, `subido_por`), que sustituye a `storage.objects`, y funciones en `public` que respeten las reglas actuales:

| Función SQL | Quién | Qué hace |
|---|---|---|
| `autorizar_subida(carpeta, sitio)` | `anon` y `authenticated` | Comprueba permisos y topes, genera la ruta en el servidor, la registra y la devuelve |
| `fotos_visibles(carpeta, rutas)` | `anon` y `authenticated` | Devuelve solo las rutas que esa persona puede ver; máximo 50 |
| `fotos_borrables(carpeta, rutas)` | `authenticated` | Devuelve solo las rutas que esa persona puede borrar |
| `olvidar_fotos(carpeta, rutas)` | `authenticated` | Vuelve a comprobar el permiso y quita los registros |
| `fotos_sin_uso()` | `authenticated`, solo coordinación | Igual que hoy, sobre `privado.fotos` |

- Los topes se comprueban con un bloqueo por sitio o persona (`pg_advisory_xact_lock`), para que dos envíos simultáneos no los rebasen.
- Las rutas conservan su forma: `<sitio_id>/<uuid>.jpg` y `<usuario_id>/<uuid>.jpg`. En S3 llevan el prefijo `reportes/` o `perfiles/`.
- `reportes.foto_path` y `miembros.foto_path` deben apuntar a una ruta registrada en `privado.fotos`, además de cumplir sus límites actuales.

Operaciones de la función, todas con `POST`:

| Ruta | Comportamiento |
|---|---|
| `/subir` | Llama a `autorizar_subida` y devuelve un **presigned POST** de 5 minutos |
| `/ver` | Llama a `fotos_visibles` y devuelve enlaces `GET`: 1 hora en reportes, 10 minutos en perfiles |
| `/borrar` | `fotos_borrables`, borra en S3 y después llama a `olvidar_fotos` |
| `/limpiar` | Solo coordinación. Lista los archivos del bucket con más de una hora, pregunta a la base cuáles no tienen registro y los borra. Ver "Archivos sin registro" |
| `/borrar-cuenta` | Ver abajo |

- Usa presigned POST, no PUT: permite exigir `content-length-range` (1,048,576 bytes en reportes y 204,800 en perfiles) y `Content-Type: image/jpeg`.
- La función llama a la base **como quien hizo la petición**: reenvía su token con `webTokenProvider`, o usa solo la clave publicable si es visitante. No uses `service_role` para leer o autorizar fotos.
- La carpeta y la ruta de cada foto salen de lo que devuelve la base, nunca del navegador. Si la base devuelve algo con otra forma, no se firma ni se borra nada.
- Los registros de la función guardan solo la operación, el estado y el tiempo, y se borran a los 14 días.
- La URL usa `AuthType: NONE` porque los vecinos reportan sin cuenta. Valida método, tamaño y forma de cada petición, y no devuelvas errores internos.
- CORS exacto en la función y en el bucket, solo con las direcciones del ambiente. Las vistas previas de pull request cambian de dirección; prueba las fotos en la dirección fija del ambiente `preview`.
- Bucket con bloqueo de acceso público, cifrado, solo HTTPS y `DeletionPolicy: Retain`. Los permisos de la función se limitan a esos dos prefijos.
- Limita la concurrencia de la función para acotar costos. Una cuenta nueva puede tener un tope bajo que lo impida; si falla, infórmalo.
- No registres tokens, contraseñas, comentarios ni enlaces firmados.

### Archivos sin registro
`olvidar_fotos` está abierta a cualquier miembro desde el navegador, porque `/borrar` la usa con el token de quien pide. Un miembro puede llamarla directamente: el registro se borra, el archivo sigue en S3 y `fotos_sin_uso` ya no lo encuentra, porque esa función solo mira `privado.fotos`. También le permite rebasar el tope de 3 fotos de perfil, que se cuenta sobre esa tabla.

Solución, en la fase 4:
- Una migración nueva agrega una función en `public`, por ejemplo `fotos_sin_registro(carpeta, rutas)`, que recibe rutas del bucket y devuelve las que no están en `privado.fotos`. Solo coordinación puede usarla: la propia función comprueba `privado.es_coordinador()`.
- `/limpiar` reenvía el token de quien pide. No usa `service_role` ni permisos de administrador. Lista los archivos de `reportes/` y `perfiles/` con más de una hora, pregunta a la base cuáles no tienen registro y borra esos. Devuelve solo cuántos borró.
- Prueba: olvidar una foto sin borrar el archivo, comprobar que `/limpiar` lo elimina, y que alguien que no es coordinador recibe un rechazo y no se borra nada.

### Borrar la cuenta propia
Reemplaza `borrar_mi_cuenta()` por `/borrar-cuenta`, que recibe el token y la contraseña. La función de fotos hace, en este orden:
1. Saca quién es la persona del token con `mis_datos()` (que la base valida y que ahora devuelve también el `id`). No confía en un id enviado por el navegador.
2. Cuenta el intento con `registrar_intento_borrado()`: 5 cada 15 minutos por cuenta, guardados en la base. El backend local no limita por sí mismo los intentos de contraseña (15 seguidos dieron 401). La documentación dice que en un backend desplegado sí hay un límite por dirección, pero esa dirección sería la de la función, compartida por todos, y no se comprobó.
3. Comprueba la contraseña en el servidor con `/auth/sign-in/email`, usando el correo de esa sesión, y verifica que sea la misma cuenta. Cierra la sesión que abrió esa comprobación con `/auth/sign-out`, mandando la cookie y el origen del propio backend. Un `Authorization: Bearer` con el token de sesión lo rechaza la pasarela.
4. Comprueba que no sea la última persona en coordinación, antes de borrar. Si no, `deleteUser` falla con un 500 sin mensaje (punto 3 de "Puntos por comprobar").
5. Invoca la función `EliminarCuenta`, que borra la cuenta con `createServerAdmin(...).deleteUser(...)`. La cascada quita su perfil y deja sin autor sus sitios y conteos. Un trigger marca como olvidadas sus fotos de perfil.
6. Borra de S3 los archivos de `perfiles/<id>/`. Si este paso falla, la cuenta ya no existe y los archivos son archivos sin registro: `/limpiar` los encuentra.

**Dos funciones, para limitar los permisos de administrador.** `FuncionFotos` no tiene `amplifygen3:Connect`. Solo `EliminarCuenta` lo tiene, limitado a la rama del ambiente, sin URL pública, y solo la invoca `FuncionFotos` (permiso `lambda:InvokeFunction` sobre ese único ARN). Hace una sola cosa: borrar el id que recibe.

### Topes de fotos que cuentan aunque la foto se olvide
`olvidar_fotos` no borra el registro: lo marca con `olvidada_en` y deja sin foto a los reportes y perfiles que la usaban. Por eso las autorizaciones siguen contando:
- Reportes: 20 autorizaciones por sitio y hora, vigentes u olvidadas.
- Perfiles: 3 fotos vigentes por persona, y además 6 autorizaciones por persona y hora, vigentes u olvidadas. Cambiar la foto de forma normal usa una autorización cada vez y sigue funcionando.
- `fotos_visibles`, `fotos_borrables` y `fotos_sin_uso` solo miran fotos vigentes.
- Al salir una persona del comité (la quitan o borra su cuenta), un trigger marca olvidadas sus fotos de perfil.
- `fotos_sin_uso` solo encuentra registros vigentes sin uso. Los archivos de fotos olvidadas, de cuentas borradas o puestos sin registro los encuentra `/limpiar`. En la página, el botón de limpieza de coordinación hace las dos cosas.

### Una foto de reporte no se ve ni se publica hasta pasados 6 minutos
Cualquiera puede subir una foto sin cuenta, y solo el comité puede aceptarla para que sea pública. Pero el formulario firmado dura 5 minutos y **se puede usar varias veces con la misma ruta, y cada subida reemplaza a la anterior** (comprobado con el S3 simulado, `functions/test/integracion-local.mjs`). Sin más, un visitante podría cambiar la imagen después de que el comité la aceptó. Por eso la base (migración `foto_espera_antes_de_publicar`) hace esto:
- `fotos_visibles` no devuelve una foto de reporte autorizada hace menos de 6 minutos, a nadie, tampoco al comité.
- Un trigger impide pasar un reporte a `revisado = true` si su foto se autorizó hace menos de 6 minutos: "La foto todavía se está procesando. Intenta en unos minutos." Descartar el reporte (borrarlo) se permite siempre.
- La página le dice al comité, mientras no puede ver la foto: "La foto estará lista unos minutos después del envío." Quien reporta no nota ningún paso extra.
- Los 6 minutos son los 5 del formulario más 1 de margen (relojes y tiempos de la función). `functions/test/reglas.test.mjs` falla si `SUBIR_SEGUNDOS` llega a igualar la espera o deja menos de 30 segundos de margen. Las fotos de perfil no esperan: solo las ven el comité y su dueña.

### Lo que la función no puede comprobar
S3 no revisa el contenido: el formulario firmado exige `Content-Type: image/jpeg` y el tamaño, pero un archivo que no sea JPEG con esa etiqueta se guarda. Las fotos se sirven siempre con `ResponseContentType: image/jpeg` y solo se usan en `<img>`. Un JWT vale 15 minutos aunque la cuenta se borre; la base ya no la reconoce como miembro.

## Orden para crear el backend en AWS
La app ya existe y se publica desde git. No la borres ni crees otra.
1. `aws amplifygen3 app get --app hermosillo-verde --output json` debe mostrar `"Backend": null`.
2. `aws amplifygen3 env edit --env preview --deploy-on-fork-pull-request disable`. Sin esto, AWS no permite agregar el backend.
3. `aws amplifygen3 app edit --app hermosillo-verde --backend add`. Un push no crea el backend por sí solo.
4. Publicar `aws-datos` en `preview`: la publicación aplica las migraciones.
5. `aws amplifygen3 backend info --env preview --output json`: usar los valores para desplegar la función.
6. Guardar la dirección de la función con `aws amplifygen3 var set FOTOS_URL <dirección> --env preview` y volver a publicar.

La primera publicación aún no tiene `FOTOS_URL`. Resuélvelo para esa única vez sin debilitar la comprobación, por ejemplo con una dirección `https://` temporal.

Antes de cada comando que cree, cambie o borre algo en AWS, muestra el comando, di qué hace y pide aprobación. **Nunca** ejecutes `--allow-destroy`, `backend remove`, `app delete` ni `db query` que borre datos sin una aprobación específica.

## Dependencias con avisos de seguridad
`npm audit` (en `functions/`) marca **better-auth** con el aviso [GHSA-q747-mqgr-4gh7](https://github.com/advisories/GHSA-q747-mqgr-4gh7) (gravedad alta, publicado el 22 de diciembre de 2026): los números de teléfono se pueden reclamar antes de verificarse. Llega con el SDK de AWS: `@aws-amplifygen3/auth-js@1.0.0` fija `better-auth@1.7.7`, y `backend-client-js` depende de él. La versión corregida de better-auth es la 1.7.16 (o la 1.8.0-beta.5), pero hoy el SDK solo tiene la versión 1.0.0 publicada, así que `npm audit` dice "No fix available".

- **No usamos teléfonos.** La configuración de `backend.auth` no activa ningún método de teléfono ni proveedor social, y `tests/amplify.test.mjs` lo vigila. El backend lo opera AWS; el aviso afecta aquí a las copias del cliente que van en `functions/node_modules` y en `vendor/amplify-backend-1.0.0/`.
- **Antes de la fase 6:** revisar si ya hay una versión del SDK que fije better-auth 1.7.16 o superior. Si la hay, actualizar `functions/` y volver a empaquetar `vendor/` con una carpeta nueva (ver `vendor/amplify-backend-1.0.0/LEEME.md`). Si no la hay, decidir con la persona si se acepta el aviso con esta nota o si se prueba un `overrides` de npm solo en `functions/`.
- **No usar `npm audit fix --force`**: propone cambios que rompen el SDK.

**Resultado del ensayo (29 de diciembre de 2026):**
- El backend ya existía desde que se creó la app: `Backend` nunca fue `null`, y los pasos 2 y 3 no hicieron falta. Las publicaciones de `preview` fallaban solo por falta de `FOTOS_URL` y `FOTOS_BUCKET_URL`.
- Cada rama de git empujada creó su propia base en `preview`. El ambiente usa la de `aws-datos`; todo comando debe llevar `--branch-arn`, o el CLI pregunta cuál.
- No hizo falta SAM. `aws cloudformation package` y `aws cloudformation deploy --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND` despliegan la plantilla, desde una copia con `src/`, `package.json`, `package-lock.json`, `template.yaml` y `npm ci --omit=dev --ignore-scripts`. El conjunto se llama `hv-fotos-preview`; el código va en un bucket privado aparte.
- La cuota de Lambda es de 10 ejecuciones: se desplegó sin reserva.
- Página publicada con `aws amplifygen3 deploy --env preview --branch-arn <rama aws-datos>`. El entorno de compilación sí tiene Node.
- Permisos 27 de 27, fotos y cuentas 11 de 11, `db lint` sin errores, y los registros solo guardan operación, estado y tiempo.
- La base de `production` está vacía y sin configurar: conserva el registro abierto de fábrica. Se cierra al publicar `master` en la fase 6. Comprobarlo entonces, antes de crear cuentas.
- El plan gratuito de la cuenta vence el 11 de junio de 2027; al vencer, AWS cierra la cuenta y guarda los datos 90 días.

**Preparado antes de tocar AWS:**
- La reserva de ejecuciones es opcional (`EjecucionesSimultaneas`, 0 de fábrica). Reservar 5 + 2 exige que a la cuenta le queden 107 sin reservar, y una cuenta nueva puede tener menos. Sin reserva, el tope es el general de la cuenta. Si la cuota alcanza, desplegar con `EjecucionesSimultaneas=5`.
- `node tests/api-local.mjs --env preview` prueba los permisos, y `node functions/test/nube.mjs --env preview` la función, el bucket y el borrado de cuentas. Ninguno acepta `production`. Correrlos **antes** de crear cuentas reales: suponen que nadie más coordina.
- Al terminar borran lo que crearon, menos la cuenta de coordinación si es la única (la base no lo permite). Borrarla cuando exista la coordinación real.
- Publicar con `aws amplifygen3 deploy` desde un clon limpio, para no crear una base por cada rama. Con el backend creado, cada rama que se empuje puede crear la suya: revisar con `aws amplifygen3 branch list --all`.

## Costos y límites

| | Basic (gratis) | Pro (20 dólares al mes) |
|---|---|---|
| Se pausa | Tras 7 días sin uso; se reactiva con `aws amplifygen3 backend resume` | La documentación solo menciona esa pausa en Basic |
| Recuperar un momento anterior | No | 7 días |
| Base de datos | 1 GB por rama | 10 GB |

S3, Lambda y los registros de CloudWatch se cobran aparte del plan. Usa Basic para desarrollar y probar. La persona elige el plan de producción en la fase 6.

## Puntos por comprobar
No están claros en la documentación. Compruébalos en local antes de construir encima y anota aquí el resultado.

1. ¿Una función `security definer` de una migración puede leer `id` y `email` de `auth."user"`? La usan `mis_datos`, `alta_miembro` y `anotar`. Para `mis_datos`, la alternativa es `auth.email()`.
2. ¿La Data API entrega al navegador el texto de `raise exception` con código `P0001`? La página muestra esos mensajes.
3. ¿El trigger de último coordinador detiene el borrado en cascada desde `auth."user"`, y qué error devuelve?
4. ¿La Data API permite `select` con grants por columna y tablas relacionadas, como `sitios(..., conteos(id, fecha, vivos))`, para `anon`?
5. ¿El SDK empaquetado funciona en el navegador con la CSP actual? Ya se comprobó en Node que la versión 1.0.0 se empaqueta con esbuild (`--format=iife --platform=browser`, 216 KB), no contiene `eval` ni `new Function`, y tiene los métodos de la tabla de equivalencias.
6. ¿Cuánto tarda la primera consulta después de que la base queda inactiva? Debe caber en los 3 segundos que tiene `anon`, o la página debe reintentar.

**Resultados en el backend local (imagen 1.2.1, PostgreSQL 17.12):**

1. **Sí.** Una función `security definer` de una migración lee `id` y `email` de `auth."user"`. `mis_datos`, `alta_miembro` y `anotar` funcionan así y no hace falta `auth.email()`. Quien entra con `db query` (`amplify_admin`) solo puede leer de esa tabla `id`, `name`, `email`, `emailVerified` y `createdAt`, y no puede usar `SET ROLE`.
2. **Sí.** La Data API responde HTTP 400 con `code: "P0001"` y el texto exacto de `raise exception`, también en español.
3. **Sí, la cascada se detiene.** Con un solo coordinador, `aws amplifygen3 local backend user delete` (la misma vía que usará la función Lambda) falla con HTTP 500 y la cuenta y su fila de `miembros` siguen intactas. El 500 no trae el texto: el mensaje del trigger solo aparece en `aws amplifygen3 local logs`. Por eso `/borrar-cuenta` debe comprobar el último coordinador **antes** de borrar y devolver su propio mensaje. Borrar a una persona del comité sí funciona y se lleva su fila.
4. **Sí.** `anon` puede pedir `sitios?select=id,nombre,arboles,conteos(id,fecha,vivos)` con grants por columna. `creado_por` y `select=*` se rechazan con `42501`, igual que hoy. Un miembro sí ve `creado_por`.
5. Pendiente (fase 3).
6. Pendiente (fase 5, en la nube).

**Otros hallazgos de la fase 2:**
- Para llamar a la Data API como una persona, el inicio de sesión (`POST /auth/sign-in/email`) da una cookie, y `GET /auth/token` la cambia por el JWT que va en `Authorization: Bearer`. El token de sesión no sirve como `Bearer`.
- `aws amplifygen3 local reset` solo vacía el esquema `public`. Como las migraciones también crean objetos en `privado`, para reiniciar la base local hay que borrar ese esquema antes: `aws amplifygen3 local db query "drop schema if exists privado cascade"` y después `aws amplifygen3 local reset --yes`. Es solo para la base local; en preview y producción cada migración se aplica una vez.
- La Data API responde `409 WRITE_CONFLICT` cuando la RLS rechaza una inserción, como dice "Errores que cambian". Una actualización o un borrado sin permiso devuelve 0 filas sin error.
- Las tablas nuevas de `public` salen con RLS activada. Aun así las migraciones la activan de forma explícita.

Si alguno falla y obliga a cambiar el diseño, detente y explica las opciones.

## Pruebas
- **Automáticas:** las de `tests/`, con PGlite. Simula `auth."user"` con id `text`, `auth.uid()` en `text` y los roles. Corre las migraciones en orden.
- **Por la Data API:** visitante, cuenta sin alta, miembro y coordinador. No uses `aws amplifygen3 db query` para probar permisos: entra como administrador y se salta la RLS.
- **Fotos:** foto sin revisar vista por un visitante, ruta de otra persona, archivo de 2 MB, archivo que no es JPEG, envío número 21 y enlace vencido.
- **En el navegador:** iniciar sesión, registrar un sitio, contar, reportar con foto, revisar, cambiar la foto de perfil, cambiar un rol, recuperar la contraseña y borrar la cuenta.

Usa solo cuentas y datos de prueba. AWS no envía correos a dominios como `example.com`; para probar correos sin AWS usa el backend local.

## Volver atrás
Hasta la fase 6, `master` no cambia y no hay nada que revertir. Después del cambio, revierte el pull request final: Vercel y Amplify vuelven a usar Supabase, que sigue intacto. Los datos que se hayan guardado en AWS después del cambio no vuelven solos a Supabase; avísalo antes de revertir.
