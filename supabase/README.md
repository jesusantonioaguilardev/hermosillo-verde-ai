# Configurar Supabase

Guarda los sitios, los conteos, los reportes de vecinos y los perfiles del comité.

## 1. Tablas y permisos

En **SQL Editor**, pega todo [schema.sql](schema.sql) y pulsa **Run**. Hazlo también cada vez que ese archivo cambie: se puede volver a ejecutar sin perder datos.

## 2. Cerrar el registro público

En **Authentication > Sign In / Providers**:

- Apaga **Allow new users to sign up**. Las cuentas se crean solo por invitación.
- En el proveedor **Email**, pon 10 como longitud mínima de la contraseña.

## 3. Publicar la página en Vercel

1. En [vercel.com](https://vercel.com), entra con GitHub, pulsa **Add New > Project** e importa `hermosillo-verde-ai`.
2. En **Framework Preset** elige **Other**, deja vacíos los comandos y pulsa **Deploy**.
3. Copia la dirección que te da, por ejemplo `https://hermosillo-verde.vercel.app`.

`vercel.json` ya trae las cabeceras de seguridad. Si cambias de proyecto de Supabase, actualiza ahí su dirección.

## 4. Dirección de regreso

En Supabase, **Authentication > URL Configuration**:

- **Site URL:** `https://hermosillo-verde-ai.vercel.app`
- **Redirect URLs:** `https://hermosillo-verde-ai.vercel.app/` (con la diagonal al final). No uses comodines (`*`).

## 5. Acceso con Google

Cualquier cuenta de Google sirve para configurarlo. El correo de soporte que elijas lo verá la gente al entrar.

1. En [Google Cloud](https://console.cloud.google.com/), crea un proyecto llamado Hermosillo Verde.
2. Abre [Google Auth Platform](https://console.cloud.google.com/auth/overview) y complétalo: nombre de la app, correo de soporte y público **Externo**.
3. En **Data Access**, deja solo `openid`, `userinfo.email` y `userinfo.profile`. No agregues otros permisos.
4. En **Clients > Create client**, elige **Web application** y escribe:

   | Campo | Valor |
   |---|---|
   | Authorized JavaScript origins | `https://hermosillo-verde-ai.vercel.app` |
   | Authorized redirect URIs | `https://wzwdfieleybtggwvklfg.supabase.co/auth/v1/callback` |

5. Copia el **Client ID** y el **Client secret** en Supabase, **Authentication > Sign In / Providers > Google**. Actívalo y guarda.
6. En **Audience**, publica la app (**Publish app**). Mientras esté en prueba, solo entran las personas que agregues como usuarios de prueba.

El **Client secret** va solo en Supabase: nunca en el código, en el repositorio ni en un chat.

El registro público sigue cerrado. Google solo deja pasar a quien ya diste de alta con ese mismo correo; a los demás los rechaza.

## 6. Dar de alta a una persona

1. En **Authentication > Users > Add user > Create new user**, escribe su correo de Google y una contraseña larga al azar. Marca **Auto Confirm User**. Con Google no se usa esa contraseña, así que no hace falta guardarla ni compartirla.
2. En **SQL Editor**, dale acceso:

   ```sql
   select privado.alta_miembro('correo@ejemplo.com', 'Nombre de la persona', 'comite');
   ```

   Para la primera cuenta usa `'coordinador'`. Después, los roles se cambian desde **Mi perfil** en la página.
3. La persona abre la página, pulsa **Iniciar sesión > Continuar con Google** y completa su perfil.

Verifica bien el correo: quien controle esa cuenta de Google tendrá el acceso.

## 7. Conectar la página

En `js/config.js` van la URL del proyecto y la clave pública ("anon" o "publishable"). Pueden estar en el repositorio. La **service_role** o **secret** no: se salta todos los permisos.

## Quién puede hacer qué

| | Visitante | Comité | Coordinador |
|---|---|---|---|
| Ver sitios, conteos y reportes publicados | Sí | Sí | Sí |
| Enviar un reporte con foto | Sí | Sí | Sí |
| Registrar jornadas y conteos | No | Sí | Sí |
| Publicar o descartar reportes | No | Sí | Sí |
| Ver nombre, comité y foto del equipo | No | Sí | Sí |
| Editar su propio perfil, menos el rol | No | Sí | Sí |
| Cambiar roles y quitar miembros | No | No | Sí |
| Borrar sitios y conteos | No | No | Sí |

Corregir o borrar un sitio o un conteo todavía no tiene pantalla: se hace en **Table Editor**.

Quitar a alguien del comité corta su acceso al instante, pero su cuenta sigue existiendo. Para borrarla, hazlo en **Authentication > Users**.

## Reportes

- Un reporte y su foto no se ven en público hasta que alguien del comité los publica.
- Las fotos se reducen antes de subirse y pierden sus metadatos, incluida la ubicación del celular.
- Cada sitio acepta hasta 20 reportes por hora, para frenar el abuso.
- Para un cartel con QR en el sitio, usa la dirección de la página con `?reportar=ID_DEL_SITIO` al final. El ID está en la tabla `sitios`.

## Opcional: correos con Gmail

Solo hace falta para invitar por correo a quien no usa Google, recuperar contraseñas y cambiar de correo.

El correo incluido en Supabase solo escribe a miembros de tu organización y manda 2 mensajes por hora.

1. Crea una cuenta de Gmail para el proyecto y actívale la verificación en dos pasos.
2. En [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), crea una contraseña de aplicación.
3. En Supabase, busca **SMTP Settings** dentro de **Authentication**, activa el SMTP propio y escribe:

   | Campo | Valor |
   |---|---|
   | Sender email | el Gmail del proyecto |
   | Sender name | Hermosillo Verde |
   | Host | `smtp.gmail.com` |
   | Port | `465` |
   | Username | el Gmail del proyecto |
   | Password | la contraseña de aplicación, sin espacios |

Esa contraseña va solo en Supabase: nunca en el código, en el repositorio ni en un chat.
