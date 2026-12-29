# Conectar Supabase

Guarda los sitios de plantación, los conteos y los reportes de vecinos. Se hace una sola vez.

1. **Crea el proyecto.** Entra a [supabase.com](https://supabase.com), crea un proyecto gratuito y espera a que termine.
2. **Crea las tablas.** Abre **SQL Editor**, pega todo [schema.sql](schema.sql) y pulsa **Run**. Se puede volver a ejecutar sin perder datos.
3. **Cierra el registro público.** En **Authentication > Sign In / Providers**, desactiva que cualquiera pueda crear cuentas ("Allow new users to sign up").
4. **Crea las cuentas del comité.** En **Authentication > Users > Add user**, crea cada cuenta con correo y contraseña, y marca "Auto Confirm User".
5. **Dales permiso.** En **SQL Editor**, cambia el correo y el nombre y ejecuta:

   ```sql
   insert into public.miembros (usuario_id, nombre, rol)
   select id, 'Nombre de la persona', 'coordinador'
   from auth.users where email = 'correo@ejemplo.com';
   ```

   Usa `'coordinador'` para quien administra y `'comite'` para los demás.
6. **Conecta la página.** Copia la URL del proyecto y la clave pública ("anon" o "publishable") en `js/config.js`:

   ```js
   window.SUPABASE_URL = 'https://tu-proyecto.supabase.co';
   window.SUPABASE_ANON_KEY = 'tu-clave-publica';
   ```

   Esa clave puede estar en el repositorio. La **service_role** o **secret** no: se salta todos los permisos.

## Quién puede hacer qué

| | Visitante | Comité | Coordinador |
|---|---|---|---|
| Ver sitios, conteos y reportes publicados | Sí | Sí | Sí |
| Enviar un reporte con foto | Sí | Sí | Sí |
| Registrar jornadas y conteos | No | Sí | Sí |
| Publicar o descartar reportes | No | Sí | Sí |
| Borrar sitios y conteos | No | No | Sí |

Corregir o borrar un sitio o un conteo todavía no tiene pantalla: se hace en **Table Editor**.

## Reportes

- Un reporte y su foto no se ven en público hasta que alguien del comité los publica.
- Las fotos se reducen antes de subirse y pierden sus metadatos, incluida la ubicación del celular.
- Cada sitio acepta hasta 20 reportes por hora, para frenar el abuso.
- Para un cartel con QR en el sitio, usa la dirección de la página con `?reportar=ID_DEL_SITIO` al final. El ID está en la tabla `sitios`.
