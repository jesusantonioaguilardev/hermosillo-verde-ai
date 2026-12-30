-- Hermosillo Verde: sitios de plantación, conteos, reportes vecinales y perfiles del comité.
-- Es el mismo diseño de supabase/schema.sql, adaptado a Amplify: las cuentas viven en auth."user"
-- y sus ids son texto. Las fotos y su control están en la migración siguiente.
--
-- Quién puede hacer qué:
--   Visitante: ver sitios, conteos y reportes ya revisados; enviar reportes.
--   Miembro (tabla miembros): además, registrar sitios y conteos, revisar reportes,
--     ver los perfiles del comité y editar el suyo (menos el rol).
--   Coordinador: además, corregir o borrar lo que registró cualquier miembro, cambiar roles y quitar miembros.

create schema if not exists privado;

create table public.miembros (
    usuario_id text primary key references auth."user" (id) on delete cascade,
    nombre text not null check (char_length(nombre) between 1 and 80),
    rol text not null default 'comite' check (rol in ('comite', 'coordinador')),
    creado_en timestamptz not null default now(),
    comite text constraint miembros_comite_check check (char_length(btrim(comite)) between 3 and 80),
    foto_path text constraint miembros_foto_check check (foto_path like usuario_id || '/%' and char_length(foto_path) <= 90)
);

create table public.sitios (
    id uuid primary key default gen_random_uuid(),
    nombre text not null check (char_length(btrim(nombre)) between 3 and 80),
    lat double precision not null check (lat between 28.7 and 29.5),
    lng double precision not null check (lng between -111.4 and -110.6),
    colonia text check (char_length(colonia) <= 120),
    fecha date not null check (fecha >= date '2020-01-01'),
    comite text not null check (char_length(btrim(comite)) between 3 and 80),
    mezquite integer not null default 0 check (mezquite between 0 and 5000),
    palo_verde integer not null default 0 check (palo_verde between 0 and 5000),
    palo_fierro integer not null default 0 check (palo_fierro between 0 and 5000),
    torote integer not null default 0 check (torote between 0 and 5000),
    arboles integer generated always as (mezquite + palo_verde + palo_fierro + torote) stored,
    cajete boolean not null default false,
    acolchado boolean not null default false,
    goteo boolean not null default false,
    en_muestra boolean not null default true,
    creado_por text default auth.uid() references auth."user" (id) on delete set null,
    creado_en timestamptz not null default now(),
    constraint sitios_con_arboles check (mezquite + palo_verde + palo_fierro + torote > 0)
);

create table public.conteos (
    id uuid primary key default gen_random_uuid(),
    sitio_id uuid not null references public.sitios (id) on delete cascade,
    fecha date not null,
    vivos integer not null check (vivos >= 0),
    creado_por text default auth.uid() references auth."user" (id) on delete set null,
    creado_en timestamptz not null default now(),
    unique (sitio_id, fecha)
);

create table public.reportes (
    id uuid primary key default gen_random_uuid(),
    sitio_id uuid not null references public.sitios (id) on delete cascade,
    estado text not null check (estado in ('bien', 'algunos_secos', 'mayoria_secos', 'falta_riego', 'danado')),
    comentario text check (char_length(comentario) <= 500),
    foto_path text unique check (char_length(foto_path) <= 120),
    revisado boolean not null default false,
    creado_en timestamptz not null default now(),
    constraint foto_del_sitio check (foto_path is null or foto_path like sitio_id::text || '/%')
);

create index reportes_sitio_idx on public.reportes (sitio_id, creado_en desc);

-- Quién hizo qué. Vive en el esquema privado: la API no la expone y solo los triggers escriben en ella.
-- "registro" guarda el id de un sitio, conteo o reporte (uuid) o el de una persona (texto), por eso es texto.
create table privado.bitacora (
    id bigint generated always as identity primary key,
    momento timestamptz not null default now(),
    autor text references auth."user" (id) on delete set null,
    accion text not null,
    tabla text not null,
    registro text not null,
    sitio text,
    cambios jsonb
);
alter table privado.bitacora enable row level security;
revoke all on privado.bitacora from public, anon, authenticated;

-- ---------- Funciones ----------

create function privado.es_miembro() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.miembros where usuario_id = auth.uid());
$$;

create function privado.es_coordinador() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.miembros where usuario_id = auth.uid() and rol = 'coordinador');
$$;

create function privado.foto_revisada(ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.reportes where foto_path = ruta and revisado);
$$;

create function privado.sitio_existe(id_texto text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.sitios where id::text = id_texto);
$$;

-- Para usar solo con "aws amplifygen3 db query": select privado.alta_miembro('correo@ejemplo.com', 'Nombre', 'comite');
-- La cuenta debe existir antes (aws amplifygen3 backend user create). Nadie más puede ejecutarla.
create function privado.alta_miembro(correo text, nombre_miembro text, rol_miembro text default 'comite') returns text
language plpgsql security definer set search_path = '' as $$
declare id_usuario text;
begin
    select id into id_usuario from auth."user" where lower(email) = lower(btrim(correo));
    if id_usuario is null then
        raise exception 'No hay ninguna cuenta con ese correo. Créala primero con aws amplifygen3 backend user create';
    end if;
    insert into public.miembros (usuario_id, nombre, rol) values (id_usuario, nombre_miembro, rol_miembro)
    on conflict (usuario_id) do update set nombre = excluded.nombre, rol = excluded.rol;
    return 'Listo: ' || nombre_miembro || ' (' || rol_miembro || ')';
end $$;

create function privado.exigir_otro_coordinador(excepto text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    -- El bloqueo evita que dos coordinadores se quiten el rol al mismo tiempo.
    lock table public.miembros in share row exclusive mode;
    if exists (select 1 from public.miembros where usuario_id = excepto and rol = 'coordinador')
       and not exists (select 1 from public.miembros where usuario_id <> excepto and rol = 'coordinador') then
        raise exception 'Debe quedar al menos un coordinador. Nombra a otra persona primero';
    end if;
end $$;

-- Protege a la última persona en coordinación también cuando se borra su cuenta:
-- la cascada desde auth."user" borra su fila de miembros y pasa por aquí.
create function privado.proteger_ultimo_coordinador() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    perform privado.exigir_otro_coordinador(old.usuario_id);
    return old;
end $$;

create function public.cambiar_rol(miembro text, nuevo_rol text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not privado.es_coordinador() then
        raise exception 'Solo un coordinador puede cambiar roles' using errcode = '42501';
    end if;
    if nuevo_rol <> 'coordinador' then
        perform privado.exigir_otro_coordinador(miembro);
    end if;
    update public.miembros set rol = nuevo_rol where usuario_id = miembro;
end $$;

create function public.quitar_miembro(miembro text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not privado.es_coordinador() then
        raise exception 'Solo un coordinador puede quitar miembros' using errcode = '42501';
    end if;
    perform privado.exigir_otro_coordinador(miembro);
    delete from public.miembros where usuario_id = miembro;
end $$;

create function public.mis_datos() returns jsonb
language sql stable security definer set search_path = '' as $$
    select jsonb_build_object(
        'correo', (select email from auth."user" where id = auth.uid()),
        'perfil', (select to_jsonb(m) from public.miembros m where m.usuario_id = auth.uid()),
        'sitios_registrados', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from public.sitios s where s.creado_por = auth.uid()),
        'conteos_registrados', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.conteos c where c.creado_por = auth.uid())
    );
$$;

-- "Hoy" se calcula en hora de Hermosillo: en UTC, una captura de la tarde ya sería del día siguiente.
create function privado.validar_sitio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if new.fecha > (now() at time zone 'America/Hermosillo')::date then
        raise exception 'La fecha de la jornada no puede ser futura';
    end if;
    if exists (select 1 from public.conteos c where c.sitio_id = new.id
               and (c.vivos > new.mezquite + new.palo_verde + new.palo_fierro + new.torote or c.fecha < new.fecha)) then
        raise exception 'El cambio contradice un conteo ya registrado en este sitio';
    end if;
    return new;
end $$;

create function privado.validar_conteo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
    select fecha, arboles into s from public.sitios where id = new.sitio_id;
    if new.vivos > s.arboles then
        raise exception 'No puede haber más árboles vivos (%) que plantados (%)', new.vivos, s.arboles;
    end if;
    if new.fecha < s.fecha then
        raise exception 'El conteo no puede ser anterior a la jornada';
    end if;
    if new.fecha > (now() at time zone 'America/Hermosillo')::date then
        raise exception 'La fecha del conteo no puede ser futura';
    end if;
    return new;
end $$;

-- Los reportes no piden cuenta: este tope frena el abuso.
create function privado.limitar_reportes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if (select count(*) from public.reportes
        where sitio_id = new.sitio_id and creado_en > now() - interval '1 hour') >= 20 then
        raise exception 'Este sitio ya recibió muchos reportes en la última hora. Intenta más tarde';
    end if;
    return new;
end $$;

create function privado.anotar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    fila jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
    previa jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
    diferencias jsonb;
    nombre_sitio text;
begin
    if tg_op = 'UPDATE' then
        -- De los reportes no se copia el comentario; de los perfiles, solo el rol.
        select jsonb_object_agg(n.key, jsonb_build_array(previa -> n.key, n.value)) into diferencias
        from jsonb_each(fila) n
        where n.value is distinct from previa -> n.key
          and n.key not in ('creado_por', 'arboles')
          and (tg_table_name <> 'miembros' or n.key = 'rol')
          and (tg_table_name <> 'reportes' or n.key = 'revisado');
        if diferencias is null then return null; end if;
    end if;

    if tg_table_name = 'sitios' then
        nombre_sitio := fila ->> 'nombre';
    elsif tg_table_name in ('conteos', 'reportes') then
        select nombre into nombre_sitio from public.sitios where id = (fila ->> 'sitio_id')::uuid;
        -- Si el sitio ya no existe, se borró en cascada y eso ya quedó anotado.
        if nombre_sitio is null then return null; end if;
    end if;

    insert into privado.bitacora (autor, accion, tabla, registro, sitio, cambios)
    values (
        (select id from auth."user" where id = auth.uid()), lower(tg_op), tg_table_name,
        coalesce(fila ->> 'id', fila ->> 'usuario_id'), nombre_sitio, diferencias
    );
    return null;
end $$;

create function public.ver_bitacora() returns table (momento timestamptz, autor text, accion text, tabla text, sitio text, persona text, cambios jsonb)
language sql stable security definer set search_path = '' as $$
    select b.momento, a.nombre, b.accion, b.tabla, b.sitio, p.nombre, b.cambios
    from privado.bitacora b
    left join public.miembros a on a.usuario_id = b.autor
    left join public.miembros p on b.tabla = 'miembros' and p.usuario_id = b.registro
    where privado.es_coordinador()
    order by b.id desc limit 100;
$$;

create trigger anotar after insert or update or delete on public.sitios for each row execute function privado.anotar();
create trigger anotar after insert or update or delete on public.conteos for each row execute function privado.anotar();
-- Los reportes nuevos son de visitantes y ya tienen su fecha; se anota lo que decide el comité.
create trigger anotar after update or delete on public.reportes for each row execute function privado.anotar();
create trigger anotar after insert or update or delete on public.miembros for each row execute function privado.anotar();

create trigger validar_sitio before insert or update on public.sitios
    for each row execute function privado.validar_sitio();
create trigger validar_conteo before insert or update on public.conteos
    for each row execute function privado.validar_conteo();
create trigger limitar_reportes before insert on public.reportes
    for each row execute function privado.limitar_reportes();
create trigger proteger_ultimo_coordinador before delete on public.miembros
    for each row execute function privado.proteger_ultimo_coordinador();

-- ---------- Permisos ----------
-- Las tablas y funciones nuevas no traen permisos para anon ni authenticated: aquí se dan uno por uno.

alter table public.miembros enable row level security;
alter table public.sitios enable row level security;
alter table public.conteos enable row level security;
alter table public.reportes enable row level security;

revoke all on public.miembros, public.sitios, public.conteos, public.reportes from anon, authenticated;
grant usage on schema privado to anon, authenticated;
revoke all on all functions in schema privado from public, anon, authenticated;
grant execute on function privado.es_miembro(), privado.es_coordinador(),
    privado.foto_revisada(text), privado.sitio_existe(text) to anon, authenticated;
revoke all on function public.ver_bitacora() from public, anon;
grant execute on function public.ver_bitacora() to authenticated;
revoke all on function public.cambiar_rol(text, text), public.quitar_miembro(text),
    public.mis_datos() from public, anon;
grant execute on function public.cambiar_rol(text, text), public.quitar_miembro(text),
    public.mis_datos() to authenticated;

-- creado_por no se da a los visitantes: el público no necesita saber qué cuenta registró cada cosa.
grant select (id, nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote, arboles,
    cajete, acolchado, goteo, en_muestra, creado_en) on public.sitios to anon;
grant select (id, sitio_id, fecha, vivos, creado_en) on public.conteos to anon;
grant select on public.reportes to anon;
grant select on public.sitios, public.conteos, public.reportes to authenticated;
grant select on public.miembros to authenticated;
grant update (nombre, comite, foto_path) on public.miembros to authenticated;
grant insert (sitio_id, estado, comentario, foto_path) on public.reportes to anon, authenticated;
grant insert (nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote,
    cajete, acolchado, goteo, en_muestra) on public.sitios to authenticated;
grant update (nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote,
    cajete, acolchado, goteo, en_muestra) on public.sitios to authenticated;
grant insert (sitio_id, fecha, vivos) on public.conteos to authenticated;
grant update (fecha, vivos) on public.conteos to authenticated;
grant update (revisado) on public.reportes to authenticated;
grant delete on public.sitios, public.conteos, public.reportes to authenticated;

create policy "ver perfiles del comite" on public.miembros for select to authenticated
    using ((select privado.es_miembro()));
create policy "editar mi perfil" on public.miembros for update to authenticated
    using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

create policy "ver sitios" on public.sitios for select to anon, authenticated using (true);
create policy "registrar sitios" on public.sitios for insert to authenticated
    with check ((select privado.es_miembro()));
create policy "corregir sitios" on public.sitios for update to authenticated
    using ((select privado.es_coordinador()) or ((select privado.es_miembro()) and creado_por = (select auth.uid())));
create policy "borrar sitios" on public.sitios for delete to authenticated
    using ((select privado.es_coordinador()));

create policy "ver conteos" on public.conteos for select to anon, authenticated using (true);
create policy "registrar conteos" on public.conteos for insert to authenticated
    with check ((select privado.es_miembro()));
create policy "corregir conteos" on public.conteos for update to authenticated
    using ((select privado.es_coordinador()) or ((select privado.es_miembro()) and creado_por = (select auth.uid())));
create policy "borrar conteos" on public.conteos for delete to authenticated
    using ((select privado.es_coordinador()));

create policy "ver reportes" on public.reportes for select to anon, authenticated
    using (revisado or (select privado.es_miembro()));
create policy "enviar reportes" on public.reportes for insert to anon, authenticated
    with check (not revisado);
create policy "revisar reportes" on public.reportes for update to authenticated
    using ((select privado.es_miembro()));
create policy "borrar reportes" on public.reportes for delete to authenticated
    using ((select privado.es_miembro()));
