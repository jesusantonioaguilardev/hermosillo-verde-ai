# Requisitos: pasar los datos, las cuentas y las fotos a AWS

## Introducción
La página ya se publica en AWS Amplify Gen 3 (`https://hermosillo-verde.amplify.app`, app `hermosillo-verde`, región `us-east-2`), pero sus datos, cuentas y fotos siguen en Supabase. Hay que pasarlos a AWS sin perder funciones ni protecciones, y apagar Supabase al final.

En la última revisión, Supabase tenía 0 sitios y no había cuentas reales del comité, así que se espera empezar con una base vacía. Hay que volver a confirmarlo antes del cambio final.

## Requisitos

### 1. Datos y permisos iguales
**Historia:** como coordinación, quiero que cada rol pueda hacer lo mismo que hoy, para no abrir información al mudarnos.

1. CUANDO un visitante lea datos, EL SISTEMA DEBERÁ mostrar solo sitios, conteos y reportes revisados, sin `creado_por`.
2. CUANDO un visitante envíe un reporte, EL SISTEMA DEBERÁ guardarlo sin revisar y aceptar como máximo 20 por sitio y hora.
3. SI una cuenta no está en `miembros`, ENTONCES EL SISTEMA DEBERÁ tratarla como visitante para leer y escribir.
4. CUANDO alguien del comité registre un sitio o conteo, EL SISTEMA DEBERÁ guardar su autoría desde la sesión, nunca desde lo que envíe el navegador.
5. EL SISTEMA DEBERÁ permitir a un miembro corregir solo lo propio, y a coordinación corregir y borrar lo de cualquiera.
6. EL SISTEMA DEBERÁ conservar todas las validaciones de `supabase/schema.sql`: límites, fechas en hora de Hermosillo y conteos que no superen lo plantado.
7. EL SISTEMA DEBERÁ conservar la bitácora, visible solo para coordinación.
8. EL SISTEMA DEBERÁ impedir que el comité se quede sin coordinador, también al borrar una cuenta.
9. CUANDO se quite a alguien del comité, EL SISTEMA DEBERÁ cortar su acceso de inmediato.

### 2. Cuentas
**Historia:** como integrante del comité, quiero entrar con mi correo y poder recuperar mi contraseña.

1. EL SISTEMA DEBERÁ rechazar el registro público.
2. CUANDO coordinación cree una cuenta, EL SISTEMA DEBERÁ permitir que la persona elija su contraseña con un enlace enviado a su correo.
3. CUANDO alguien pida recuperar su contraseña, EL SISTEMA DEBERÁ responder igual exista o no la cuenta.
4. EL SISTEMA DEBERÁ exigir contraseñas de 10 caracteres o más.
5. CUANDO alguien borre su cuenta, EL SISTEMA DEBERÁ exigir su contraseña en ese momento, comprobarla en el servidor, borrar su acceso, perfil y foto, y conservar sin autor sus sitios y conteos.
6. EL SISTEMA NO DEBERÁ mostrar el acceso con Google en esta etapa.

### 3. Fotos
**Historia:** como vecino, quiero enviar una foto sin que se haga pública antes de tiempo.

1. EL SISTEMA DEBERÁ guardar las fotos en un bucket S3 privado, cifrado y sin acceso público.
2. CUANDO se pida ver una foto de reporte, EL SISTEMA DEBERÁ entregarla solo si el reporte está revisado o quien la pide es del comité.
3. EL SISTEMA DEBERÁ mostrar las fotos de perfil solo al comité y a su dueño.
4. EL SISTEMA DEBERÁ limitar las fotos en el servidor: JPEG, 1 MB y 20 por sitio y hora en reportes; JPEG, 200 KB y 3 por persona en perfiles.
5. EL SISTEMA DEBERÁ entregar enlaces temporales: 5 minutos para subir, 1 hora para ver reportes y 10 minutos para ver perfiles.
6. EL SISTEMA DEBERÁ permitir a coordinación encontrar y borrar las fotos que nadie usa.

### 4. Página
**Historia:** como visitante, quiero que la página funcione igual durante y después de la mudanza.

1. MIENTRAS dure la mudanza, EL SISTEMA DEBERÁ mantener funcionando sin cambios `master`, Vercel y Supabase.
2. EL SISTEMA DEBERÁ usar en cada ambiente solo su propio backend; una vista previa nunca escribe en producción.
3. EL SISTEMA DEBERÁ conservar la CSP con direcciones exactas, sin comodines.
4. SI el backend está en pausa o no responde, ENTONCES EL SISTEMA DEBERÁ mostrar un aviso claro y dejar funcionando el mapa de colonias.

### 5. Cambio final
**Historia:** como coordinación, quiero cambiar cuando todo esté probado y poder volver atrás.

1. EL SISTEMA DEBERÁ cambiar a producción solo con aprobación de la persona.
2. CUANDO se haga el cambio, EL SISTEMA DEBERÁ redirigir Vercel a AWS conservando la ruta y los parámetros, porque hay enlaces y códigos QR impresos con esa dirección.
3. EL SISTEMA DEBERÁ conservar Supabase intacto hasta que la persona confirme que AWS funciona.

## Fuera de alcance
Google, verificación en dos pasos (issue #17), cambio de correo (parte del #23), capa de fauna (#20), sitios de control (#19), rediseño y cambios a los datos del mapa.
