// AWS Amplify no permite la cabecera que impide mostrar la página dentro de otra, así que se bloquea aquí.
if (window.top !== window.self) {
    document.documentElement.hidden = true;
    window.stop();
}

// La página usaba Supabase: se borran las sesiones que hayan quedado guardadas en el navegador.
try {
    Object.keys(window.localStorage)
        .filter(clave => clave.startsWith('sb-wzwdfieleybtggwvklfg-'))
        .forEach(clave => window.localStorage.removeItem(clave));
} catch (e) {
    // Sin acceso al almacenamiento no hay nada que borrar.
}

// La primera dirección (GitHub Pages) manda a la actual. La de Vercel redirige desde vercel.json.
if (window.location.hostname === 'jesusantonioaguilardev.github.io') {
    const { pathname, search, hash } = window.location;
    window.location.replace('https://hermosillo-verde.amplify.app' + pathname.replace(/^\/hermosillo-verde-ai/, '') + search + hash);
}
