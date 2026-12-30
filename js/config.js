// Clave de OpenWeatherMap que usa la página publicada.
window.OPENWEATHER_API_KEY = '0308570d98288ac0e51b9f8e09782248';

// Direcciones del backend de cada ambiente. herramientas/construir.mjs las escribe al compilar en la etiqueta <script> de este archivo, en
// index.html, y no aquí: así viajan en el mismo documento que la política de contenido. El navegador puede mostrar una copia guardada de un
// archivo junto con otra nueva, y si no coinciden, la política bloquea la conexión.
// La clave publicable y las direcciones son públicas: lo que protege los datos son las migraciones de migrations/.
// Nunca pongas aquí una clave de administrador ni una contraseña.
(function ({ backend = '', clave = '', fotos = '' }) {
    window.AMPLIFY_BACKEND_URL = backend;
    window.AMPLIFY_BACKEND_PUBLISHABLE_KEY = clave;
    window.FOTOS_URL = fotos;
})(document.currentScript.dataset);
