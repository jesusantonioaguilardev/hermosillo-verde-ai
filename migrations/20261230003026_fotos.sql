-- Fotos: el archivo vive en un bucket S3 privado y aquí queda su registro.
-- PostgreSQL decide quién sube, ve y borra cada foto; la función Lambda solo firma lo que esta migración autoriza.
-- Reemplaza a storage.buckets, storage.objects y sus políticas de supabase/schema.sql.

-- Una fila por foto. La ruta se genera en el servidor: <sitio_id>/<uuid>.jpg en reportes y <usuario_id>/<uuid>.jpg en perfiles.
create table privado.fotos (
    carpeta text not null check (carpeta in ('reportes', 'perfiles')),
    ruta text primary key check (char_length(ruta) <= 120),
    creado_en timestamptz not null default now(),
    subido_por text references auth."user" (id) on delete set null
);
create index fotos_carpeta_idx on privado.fotos (carpeta, creado_en);
alter table privado.fotos enable row level security;
revoke all on privado.fotos from public, anon, authenticated;

-- Un reporte o un perfil solo puede apuntar a una foto registrada. Si se olvida la foto, el campo queda vacío.
alter table public.reportes add constraint reportes_foto_registrada
    foreign key (foto_path) references privado.fotos (ruta) on delete set null;
alter table public.miembros add constraint miembros_foto_registrada
    foreign key (foto_path) references privado.fotos (ruta) on delete set null;

-- Pide permiso para subir una foto y devuelve la ruta que debe usar. Un solo envío a la vez por sitio o persona,
-- para que dos envíos simultáneos no rebasen el tope.
create function public.autorizar_subida(carpeta text, sitio text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare ruta text;
begin
    if carpeta = 'reportes' then
        if sitio is null or not privado.sitio_existe(sitio) then
            raise exception 'No existe ese sitio' using errcode = '42501';
        end if;
        perform pg_advisory_xact_lock(hashtext('fotos:reportes:' || sitio));
        -- Mismo tope que los reportes: 20 fotos por sitio y hora.
        if (select count(*) from privado.fotos f
            where f.carpeta = 'reportes' and f.ruta like sitio || '/%' and f.creado_en > now() - interval '1 hour') >= 20 then
            raise exception 'Este sitio ya recibió muchas fotos en la última hora. Intenta más tarde';
        end if;
        ruta := sitio || '/' || gen_random_uuid() || '.jpg';
    elsif carpeta = 'perfiles' then
        if auth.uid() is null or not privado.es_miembro() then
            raise exception 'Tu cuenta no tiene permiso para hacer esto' using errcode = '42501';
        end if;
        perform pg_advisory_xact_lock(hashtext('fotos:perfiles:' || auth.uid()));
        if (select count(*) from privado.fotos f where f.carpeta = 'perfiles' and f.ruta like auth.uid() || '/%') >= 3 then
            raise exception 'Ya tienes 3 fotos de perfil. Espera a que se borren las que no usas';
        end if;
        ruta := auth.uid() || '/' || gen_random_uuid() || '.jpg';
    else
        raise exception 'Carpeta no válida' using errcode = '42501';
    end if;
    insert into privado.fotos (carpeta, ruta, subido_por) values (carpeta, ruta, auth.uid());
    return ruta;
end $$;

-- De las rutas pedidas, devuelve solo las que quien pregunta puede ver. Máximo 50 por vez.
create function public.fotos_visibles(carpeta text, rutas text[]) returns table (ruta text)
language plpgsql stable security definer set search_path = '' as $$
begin
    if coalesce(array_length(rutas, 1), 0) > 50 then
        raise exception 'Pide como máximo 50 fotos a la vez';
    end if;
    return query
        select f.ruta from privado.fotos f
        where f.carpeta = fotos_visibles.carpeta and f.ruta = any (rutas)
          and case f.carpeta
                when 'reportes' then privado.es_miembro() or privado.foto_revisada(f.ruta)
                else auth.uid() is not null and (privado.es_miembro() or split_part(f.ruta, '/', 1) = auth.uid())
              end;
end $$;

-- De las rutas pedidas, devuelve solo las que quien pregunta puede borrar.
create function public.fotos_borrables(carpeta text, rutas text[]) returns table (ruta text)
language plpgsql stable security definer set search_path = '' as $$
begin
    if coalesce(array_length(rutas, 1), 0) > 50 then
        raise exception 'Pide como máximo 50 fotos a la vez';
    end if;
    return query
        select f.ruta from privado.fotos f
        where f.carpeta = fotos_borrables.carpeta and f.ruta = any (rutas)
          and case f.carpeta
                when 'reportes' then privado.es_miembro()
                else auth.uid() is not null and (split_part(f.ruta, '/', 1) = auth.uid() or privado.es_coordinador())
              end;
end $$;

-- Quita los registros de las fotos que ya se borraron del bucket. Vuelve a comprobar el permiso.
create function public.olvidar_fotos(carpeta text, rutas text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare quitadas integer;
begin
    delete from privado.fotos f
    where f.carpeta = olvidar_fotos.carpeta and f.ruta in (select b.ruta from public.fotos_borrables(olvidar_fotos.carpeta, rutas) b);
    get diagnostics quitadas = row_count;
    return quitadas;
end $$;

-- Fotos que nadie usa. Se da una hora de margen por si el reporte está en camino.
create function public.fotos_sin_uso() returns table (bucket text, ruta text)
language sql stable security definer set search_path = '' as $$
    select f.carpeta, f.ruta from privado.fotos f
    where privado.es_coordinador() and f.creado_en < now() - interval '1 hour'
      and ((f.carpeta = 'reportes' and not exists (select 1 from public.reportes r where r.foto_path = f.ruta))
        or (f.carpeta = 'perfiles' and not exists (select 1 from public.miembros m where m.foto_path = f.ruta)))
    order by f.creado_en limit 500;
$$;

revoke all on function public.autorizar_subida(text, text), public.fotos_visibles(text, text[]),
    public.fotos_borrables(text, text[]), public.olvidar_fotos(text, text[]), public.fotos_sin_uso() from public, anon, authenticated;
grant execute on function public.autorizar_subida(text, text), public.fotos_visibles(text, text[]) to anon, authenticated;
grant execute on function public.fotos_borrables(text, text[]), public.olvidar_fotos(text, text[]),
    public.fotos_sin_uso() to authenticated;
