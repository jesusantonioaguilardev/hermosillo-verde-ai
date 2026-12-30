# Administrar Hermosillo Verde en AWS

La página, la base de datos, las cuentas y las fotos están en AWS (región `us-east-2`). Hay dos ambientes: `production`, que ve la gente, y `preview`, para probar.

Los comandos se corren en la carpeta del repositorio, después de iniciar sesión con `aws login`. Nunca pongas contraseñas, claves de administrador ni enlaces de correo en el repositorio o en un chat.

## Dar de alta a una persona

El registro público está cerrado: las cuentas se crean así.

1. Crea la cuenta. El comando pide una contraseña; escribe una larga al azar, no hace falta guardarla.

   ```
   aws amplifygen3 backend user create --env production --email correo@ejemplo.com --name "Nombre" --email-verified
   ```

2. Dale acceso. El rol es `comite` o `coordinador`:

   ```
   aws amplifygen3 db query --env production "select privado.alta_miembro('correo@ejemplo.com', 'Nombre', 'comite')"
   ```

3. Pídele que abra la página, pulse **Iniciar sesión > Olvidé mi contraseña** y elija la suya. El enlace dura una hora y sirve una vez. Si ve una página de error en inglés, que pida otro.

Verifica bien el correo: quien lo controle tendrá el acceso.

## Quitar a una persona

En **Mi perfil > Equipo**, la coordinación quita el acceso al instante. La cuenta queda, sin permisos. Para borrarla:

```
aws amplifygen3 backend user delete --env production --email correo@ejemplo.com
```

La base no permite quedarse sin nadie que coordine.

## Quién puede hacer qué

| | Visitante | Comité | Coordinador |
|---|---|---|---|
| Ver sitios, conteos y reportes publicados | Sí | Sí | Sí |
| Enviar un reporte con foto | Sí | Sí | Sí |
| Registrar jornadas y conteos | No | Sí | Sí |
| Aceptar o descartar reportes y sus fotos | No | Sí | Sí |
| Ver nombre, comité y foto del equipo | No | Sí | Sí |
| Editar su propio perfil, menos el rol | No | Sí | Sí |
| Corregir los sitios y conteos propios | No | Sí | Sí |
| Corregir los ajenos, borrar y cambiar roles | No | No | Sí |

Un reporte y su foto no se ven en público hasta que el comité los acepta. La foto se puede revisar 6 minutos después del envío.

## Plan, pausa y respaldo

- En el plan gratuito, AWS pausa la base tras 7 días sin uso. El mapa sigue funcionando y la página avisa. Para reactivarla: `aws amplifygen3 backend resume --app hermosillo-verde`.
- El plan gratuito de Amplify no permite volver a un momento anterior. Para tener una copia, la coordinación puede bajar los sitios y conteos desde **Descargar datos abiertos**. Esa copia no incluye reportes, fotos ni cuentas.
- El plan gratuito de la cuenta de AWS vence el 11 de junio de 2027. Si no se pasa antes al plan de pago, AWS cierra la cuenta, y con ella la página, y borra los datos 90 días después.

## Publicar cambios

Al fusionar en `master`, Amplify publica la página en `production` y aplica las migraciones nuevas. No edites una migración que ya se aplicó: agrega otra.

La función de fotos (`functions/`) se despliega aparte, un conjunto por ambiente: `hv-fotos-preview` y `hv-fotos-production`. Si cambia, copia `src/`, `package.json`, `package-lock.json` y `template.yaml` a una carpeta temporal y ahí:

```
npm ci --omit=dev --ignore-scripts
aws cloudformation package --template-file template.yaml --s3-bucket <almacén de código> --output-template-file empaquetada.yaml
aws cloudformation deploy --template-file empaquetada.yaml --stack-name hv-fotos-production --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND
```

La primera vez pide los parámetros de `template.yaml`; `aws amplifygen3 backend info --env production` da los del backend. Las salidas `FotosUrl` y `BucketUrl` se guardan con `aws amplifygen3 var set FOTOS_URL` y `FOTOS_BUCKET_URL`.

`OrigenPagina` es la dirección exacta de la página (`https://hermosilloverde.neurovectorlab.com`) y `SegundoOrigen` la de Amplify (`https://hermosillo-verde.amplify.app`), que sigue abierta. Si cambia el dominio, actualiza esos parámetros o las fotos dejarán de funcionar. También cambia la dirección en `vercel.json`, `js/redirigir.js` y las etiquetas `og:` de las páginas.

El dominio está en Hostinger. Los tres registros DNS de `hermosilloverde` deben quedarse: uno renueva el certificado HTTPS.
