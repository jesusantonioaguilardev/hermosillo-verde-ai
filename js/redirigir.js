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

// Las direcciones anteriores (GitHub Pages y Vercel) mandan a la actual. En Vercel también lo hace vercel.json.
if (['jesusantonioaguilardev.github.io', 'hermosillo-verde-ai.vercel.app'].includes(window.location.hostname)) {
    const { pathname, search, hash } = window.location;
    window.location.replace('https://hermosilloverde.neurovectorlab.com' + pathname.replace(/^\/hermosillo-verde-ai/, '') + search + hash);
}
