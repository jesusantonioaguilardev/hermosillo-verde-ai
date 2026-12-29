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

## 4. Dirección de los enlaces

En Supabase, **Authentication > URL Configuration**:

- **Site URL:** la dirección de Vercel.
- **Redirect URLs:** la misma dirección. No uses comodines (`*`).

## 5. Correos con Gmail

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

## 6. Dar de alta a una persona

1. En **Authentication > Users**, usa la opción de invitar y escribe su correo.
2. En **SQL Editor**, dale acceso:

   ```sql
   select privado.alta_miembro('correo@ejemplo.com', 'Nombre de la persona', 'comite');
   ```

   Para la primera cuenta usa `'coordinador'`. Después, los roles se cambian desde **Mi perfil** en la página.
3. La persona abre el enlace del correo, crea su contraseña y completa su perfil.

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
