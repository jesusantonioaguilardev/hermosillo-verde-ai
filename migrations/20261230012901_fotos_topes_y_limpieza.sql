-- Fotos, parte 2. No edita las migraciones anteriores: reemplaza sus funciones con "create or replace".
--
-- 1. Olvidar una foto ya no borra su registro: lo marca (olvidada_en). Así los topes de subida cuentan cada
--    autorización aunque la foto se olvide. Antes, un miembro podía llamar olvidar_fotos desde el navegador,
--    dejar el archivo en S3 y volver a subir sin límite.
-- 2. fotos_sin_registro: para que la función de fotos (solo coordinación) limpie los archivos del bucket que ya
--    no tienen registro activo.
-- 3. Al quitar a alguien del comité o borrar su cuenta, sus fotos de perfil se marcan como olvidadas.
-- 4. registrar_intento_borrado: tope de intentos al confirmar la contraseña para borrar la cuenta propia.
-- 5. mis_datos devuelve también el id de la cuenta, que la función de borrado necesita.

alter table privado.fotos add column olvidada_en timestamptz;
create index fotos_olvidadas_idx on privado.fotos (carpeta, creado_en) where olvidada_en is null;

-- Pide permiso para subir. Topes (cuentan las fotos olvidadas, porque su archivo puede seguir en el bucket):
--   reportes: 20 por sitio y hora.
--   perfiles: 3 vigentes por persona y 6 autorizaciones por persona y hora.
create or replace function public.autorizar_subida(carpeta text, sitio text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare ruta text;
begin
    if carpeta = 'reportes' then
        if sitio is null or not privado.sitio_existe(sitio) then
            raise exception 'No existe ese sitio' using errcode = '42501';
        end if;
        perform pg_advisory_xact_lock(hashtext('fotos:reportes:' || sitio));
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
        if (select count(*) from privado.fotos f
            where f.carpeta = 'perfiles' and f.ruta like auth.uid() || '/%' and f.olvidada_en is null) >= 3 then
            raise exception 'Ya tienes 3 fotos de perfil. Espera a que se borren las que no usas';
        end if;
        if (select count(*) from privado.fotos f
            where f.carpeta = 'perfiles' and f.ruta like auth.uid() || '/%' and f.creado_en > now() - interval '1 hour') >= 6 then
            raise exception 'Subiste muchas fotos de perfil en la última hora. Intenta más tarde';
        end if;
        ruta := auth.uid() || '/' || gen_random_uuid() || '.jpg';
    else
        raise exception 'Carpeta no válida' using errcode = '42501';
    end if;
    insert into privado.fotos (carpeta, ruta, subido_por) values (carpeta, ruta, auth.uid());
    return ruta;
end $$;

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
                when 'reportes' then privado.es_miembro() or privado.foto_revisada(f.ruta)
                else auth.uid() is not null and (privado.es_miembro() or split_part(f.ruta, '/', 1) = auth.uid())
              end;
end $$;

create or replace function public.fotos_borrables(carpeta text, rutas text[]) returns table (ruta text)
language plpgsql stable security definer set search_path = '' as $$
begin
    if coalesce(array_length(rutas, 1), 0) > 50 then
        raise exception 'Pide como máximo 50 fotos a la vez';
    end if;
    return query
        select f.ruta from privado.fotos f
        where f.carpeta = fotos_borrables.carpeta and f.ruta = any (rutas) and f.olvidada_en is null
          and case f.carpeta
                when 'reportes' then privado.es_miembro()
                else auth.uid() is not null and (split_part(f.ruta, '/', 1) = auth.uid() or privado.es_coordinador())
              end;
end $$;

-- Marca las fotos como olvidadas (el registro se queda: sigue contando para los topes) y deja sin foto
-- a los reportes y perfiles que la usaban. Vuelve a comprobar el permiso.
create or replace function public.olvidar_fotos(carpeta text, rutas text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare olvidadas integer;
begin
    with marcadas as (
        update privado.fotos f set olvidada_en = now()
        where f.olvidada_en is null and f.carpeta = olvidar_fotos.carpeta
          and f.ruta in (select b.ruta from public.fotos_borrables(olvidar_fotos.carpeta, rutas) b)
        returning f.ruta
    ), reportes_sin_foto as (
        update public.reportes set foto_path = null where foto_path in (select ruta from marcadas)
    ), perfiles_sin_foto as (
        update public.miembros set foto_path = null where foto_path in (select ruta from marcadas)
    )
    select count(*) into olvidadas from marcadas;
    return olvidadas;
end $$;

create or replace function public.fotos_sin_uso() returns table (bucket text, ruta text)
language sql stable security definer set search_path = '' as $$
    select f.carpeta, f.ruta from privado.fotos f
    where privado.es_coordinador() and f.olvidada_en is null and f.creado_en < now() - interval '1 hour'
      and ((f.carpeta = 'reportes' and not exists (select 1 from public.reportes r where r.foto_path = f.ruta))
        or (f.carpeta = 'perfiles' and not exists (select 1 from public.miembros m where m.foto_path = f.ruta)))
    order by f.creado_en limit 500;
$$;

-- De las rutas de archivos que hay en el bucket, devuelve las que no tienen registro activo. Solo coordinación.
create function public.fotos_sin_registro(carpeta text, rutas text[]) returns table (ruta text)
language plpgsql stable security definer set search_path = '' as $$
begin
    if not privado.es_coordinador() then
        raise exception 'Solo un coordinador puede limpiar las fotos' using errcode = '42501';
    end if;
    if carpeta not in ('reportes', 'perfiles') then
        raise exception 'Carpeta no válida' using errcode = '42501';
    end if;
    if coalesce(array_length(rutas, 1), 0) > 1000 then
        raise exception 'Pide como máximo 1000 rutas a la vez';
    end if;
    return query
        select r.ruta from unnest(rutas) as r (ruta)
        where not exists (select 1 from privado.fotos f
                          where f.ruta = r.ruta and f.carpeta = fotos_sin_registro.carpeta and f.olvidada_en is null);
end $$;

-- Al salir una persona del comité (la quitan o borra su cuenta) sus fotos de perfil quedan olvidadas.
create function privado.olvidar_fotos_de_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    update privado.fotos set olvidada_en = now()
    where carpeta = 'perfiles' and olvidada_en is null and ruta like old.usuario_id || '/%';
    return old;
end $$;
create trigger olvidar_fotos_de_perfil after delete on public.miembros
    for each row execute function privado.olvidar_fotos_de_perfil();

-- Tope de intentos al borrar la cuenta propia: 5 cada 15 minutos por cuenta. La función de fotos lo llama antes
-- de comprobar la contraseña, con la sesión de quien pide. Un éxito borra la cuenta, así que no hace falta reiniciarlo.
create table privado.intentos_borrado (
    usuario_id text not null references auth."user" (id) on delete cascade,
    momento timestamptz not null default now()
);
create index intentos_borrado_idx on privado.intentos_borrado (usuario_id, momento);
alter table privado.intentos_borrado enable row level security;
revoke all on privado.intentos_borrado from public, anon, authenticated;

create function public.registrar_intento_borrado() returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null then
        raise exception 'Tu cuenta no tiene permiso para hacer esto' using errcode = '42501';
    end if;
    perform pg_advisory_xact_lock(hashtext('borrado:' || auth.uid()));
    delete from privado.intentos_borrado where usuario_id = auth.uid() and momento < now() - interval '1 day';
    if (select count(*) from privado.intentos_borrado
        where usuario_id = auth.uid() and momento > now() - interval '15 minutes') >= 5 then
        raise exception 'Demasiados intentos. Espera 15 minutos e intenta de nuevo';
    end if;
    insert into privado.intentos_borrado (usuario_id) values (auth.uid());
end $$;

create or replace function public.mis_datos() returns jsonb
language sql stable security definer set search_path = '' as $$
    select jsonb_build_object(
        'id', auth.uid(),
        'correo', (select email from auth."user" where id = auth.uid()),
        'perfil', (select to_jsonb(m) from public.miembros m where m.usuario_id = auth.uid()),
        'sitios_registrados', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from public.sitios s where s.creado_por = auth.uid()),
        'conteos_registrados', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.conteos c where c.creado_por = auth.uid())
    );
$$;

-- ---------- Permisos ----------
revoke all on function public.fotos_sin_registro(text, text[]), public.registrar_intento_borrado() from public, anon, authenticated;
grant execute on function public.fotos_sin_registro(text, text[]), public.registrar_intento_borrado() to authenticated;
revoke all on function privado.olvidar_fotos_de_perfil() from public, anon, authenticated;
