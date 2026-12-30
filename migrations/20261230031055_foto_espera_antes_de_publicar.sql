-- Una foto de reporte no se ve ni se publica hasta que el formulario firmado con el que se subió ya venció.
--
-- Cualquiera puede subir una foto sin cuenta y solo el comité la acepta. Pero el formulario firmado dura 5 minutos
-- y se puede usar varias veces con la misma ruta: un visitante podría reemplazar la imagen DESPUÉS de que el comité
-- la aceptó. Por eso la base espera 6 minutos (5 del formulario y 1 de margen para relojes y tiempos de la función)
-- desde que autorizó la subida:
--   1. fotos_visibles no devuelve una foto de reporte autorizada hace menos de 6 minutos, ni siquiera al comité.
--   2. Un reporte con una foto así no puede pasar a revisado = true. Descartarlo (borrarlo) se permite siempre.
-- La prueba functions/test/reglas.test.mjs falla si la duración del formulario (SUBIR_SEGUNDOS) llega a igualar esta espera.

create or replace function public.fotos_visibles(carpeta text, rutas text[]) returns table (ruta text)
language plpgsql stable security definer set search_path = '' as $$
begin
    if coalesce(array_length(rutas, 1), 0) > 50 then
        raise exception 'Pide como máximo 50 fotos a la vez';
    end if;
    return query
        select f.ruta from privado.fotos f
        where f.carpeta = fotos_visibles.carpeta and f.ruta = any (rutas) and f.olvidada_en is null
          and case f.carpeta
                when 'reportes' then f.creado_en <= now() - interval '6 minutes'
                                     and (privado.es_miembro() or privado.foto_revisada(f.ruta))
                else auth.uid() is not null and (privado.es_miembro() or split_part(f.ruta, '/', 1) = auth.uid())
              end;
end $$;

create function privado.esperar_foto_antes_de_publicar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if new.revisado and not old.revisado and new.foto_path is not null
       and exists (select 1 from privado.fotos f where f.ruta = new.foto_path and f.creado_en > now() - interval '6 minutes') then
        raise exception 'La foto todavía se está procesando. Intenta en unos minutos.';
    end if;
    return new;
end $$;

create trigger esperar_foto_antes_de_publicar before update on public.reportes
    for each row execute function privado.esperar_foto_antes_de_publicar();

revoke all on function privado.esperar_foto_antes_de_publicar() from public, anon, authenticated;
