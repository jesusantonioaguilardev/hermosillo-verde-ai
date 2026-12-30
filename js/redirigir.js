// AWS Amplify no permite la cabecera que impide mostrar la página dentro de otra, así que se bloquea aquí.
if (window.top !== window.self) {
    document.documentElement.hidden = true;
    window.stop();
}

// La dirección vieja (GitHub Pages) comparte almacenamiento con otros proyectos, así que ahí no debe quedar ninguna sesión.
if (window.location.hostname === 'jesusantonioaguilardev.github.io') {
    try {
        Object.keys(window.localStorage)
            .filter(clave => clave.startsWith('sb-wzwdfieleybtggwvklfg-'))
            .forEach(clave => window.localStorage.removeItem(clave));
    } catch (e) {
        // Sin acceso al almacenamiento no hay nada que borrar.
    }
    const { pathname, search, hash } = window.location;
    window.location.replace('https://hermosillo-verde-ai.vercel.app' + pathname.replace(/^\/hermosillo-verde-ai/, '') + search + hash);
}
