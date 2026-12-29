-- Hermosillo Verde, fase 2: sitios de plantación, conteos y reportes vecinales.
-- Pégalo completo en Supabase > SQL Editor > Run. Se puede volver a ejecutar sin perder datos.
--
-- Quién puede hacer qué:
--   Visitante: ver sitios, conteos y reportes ya revisados; enviar reportes.
--   Miembro (tabla miembros): además, registrar sitios y conteos, y revisar reportes.
--   Coordinador: además, corregir o borrar lo que registró cualquier miembro.

create schema if not exists privado;

create table if not exists public.miembros (
    usuario_id uuid primary key references auth.users (id) on delete cascade,
    nombre text not null check (char_length(nombre) between 1 and 80),
    rol text not null default 'comite' check (rol in ('comite', 'coordinador')),
    creado_en timestamptz not null default now()
);

create table if not exists public.sitios (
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
    creado_por uuid default auth.uid() references auth.users (id) on delete set null,
    creado_en timestamptz not null default now(),
    constraint sitios_con_arboles check (mezquite + palo_verde + palo_fierro + torote > 0)
);

create table if not exists public.conteos (
    id uuid primary key default gen_random_uuid(),
    sitio_id uuid not null references public.sitios (id) on delete cascade,
    fecha date not null,
    vivos integer not null check (vivos >= 0),
    creado_por uuid default auth.uid() references auth.users (id) on delete set null,
    creado_en timestamptz not null default now(),
    unique (sitio_id, fecha)
);

create table if not exists public.reportes (
    id uuid primary key default gen_random_uuid(),
    sitio_id uuid not null references public.sitios (id) on delete cascade,
    estado text not null check (estado in ('bien', 'algunos_secos', 'mayoria_secos', 'falta_riego', 'danado')),
    comentario text check (char_length(comentario) <= 500),
    foto_path text unique check (char_length(foto_path) <= 120),
    revisado boolean not null default false,
    creado_en timestamptz not null default now(),
    constraint foto_del_sitio check (foto_path is null or foto_path like sitio_id::text || '/%')
);

create index if not exists reportes_sitio_idx on public.reportes (sitio_id, creado_en desc);

-- ---------- Funciones ----------

create or replace function privado.es_miembro() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.miembros where usuario_id = auth.uid());
$$;

create or replace function privado.es_coordinador() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.miembros where usuario_id = auth.uid() and rol = 'coordinador');
$$;

create or replace function privado.foto_revisada(ruta text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.reportes where foto_path = ruta and revisado);
$$;

create or replace function privado.sitio_existe(id_texto text) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.sitios where id::text = id_texto);
$$;

-- "Hoy" se calcula en hora de Hermosillo: en UTC, una captura de la tarde ya sería del día siguiente.
create or replace function privado.validar_sitio() returns trigger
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

create or replace function privado.validar_conteo() returns trigger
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
create or replace function privado.limitar_reportes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if (select count(*) from public.reportes
        where sitio_id = new.sitio_id and creado_en > now() - interval '1 hour') >= 20 then
        raise exception 'Este sitio ya recibió muchos reportes en la última hora. Intenta más tarde';
    end if;
    return new;
end $$;

drop trigger if exists validar_sitio on public.sitios;
create trigger validar_sitio before insert or update on public.sitios
    for each row execute function privado.validar_sitio();

drop trigger if exists validar_conteo on public.conteos;
create trigger validar_conteo before insert or update on public.conteos
    for each row execute function privado.validar_conteo();

drop trigger if exists limitar_reportes on public.reportes;
create trigger limitar_reportes before insert on public.reportes
    for each row execute function privado.limitar_reportes();

-- ---------- Permisos ----------

alter table public.miembros enable row level security;
alter table public.sitios enable row level security;
alter table public.conteos enable row level security;
alter table public.reportes enable row level security;

revoke all on public.miembros, public.sitios, public.conteos, public.reportes from anon, authenticated;
grant usage on schema privado to anon, authenticated;
revoke all on all functions in schema privado from public;
grant execute on function privado.es_miembro(), privado.es_coordinador(),
    privado.foto_revisada(text), privado.sitio_existe(text) to anon, authenticated;

grant select on public.sitios, public.conteos, public.reportes to anon, authenticated;
grant select on public.miembros to authenticated;
grant insert (sitio_id, estado, comentario, foto_path) on public.reportes to anon, authenticated;
grant insert (nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote,
    cajete, acolchado, goteo, en_muestra) on public.sitios to authenticated;
grant update (nombre, lat, lng, colonia, fecha, comite, mezquite, palo_verde, palo_fierro, torote,
    cajete, acolchado, goteo, en_muestra) on public.sitios to authenticated;
grant insert (sitio_id, fecha, vivos) on public.conteos to authenticated;
grant update (fecha, vivos) on public.conteos to authenticated;
grant update (revisado) on public.reportes to authenticated;
grant delete on public.sitios, public.conteos, public.reportes to authenticated;

drop policy if exists "ver mi membresia" on public.miembros;
create policy "ver mi membresia" on public.miembros for select to authenticated
    using (usuario_id = (select auth.uid()));

drop policy if exists "ver sitios" on public.sitios;
create policy "ver sitios" on public.sitios for select to anon, authenticated using (true);
drop policy if exists "registrar sitios" on public.sitios;
create policy "registrar sitios" on public.sitios for insert to authenticated
    with check ((select privado.es_miembro()));
drop policy if exists "corregir sitios" on public.sitios;
create policy "corregir sitios" on public.sitios for update to authenticated
    using ((select privado.es_coordinador()) or ((select privado.es_miembro()) and creado_por = (select auth.uid())));
drop policy if exists "borrar sitios" on public.sitios;
create policy "borrar sitios" on public.sitios for delete to authenticated
    using ((select privado.es_coordinador()));

drop policy if exists "ver conteos" on public.conteos;
create policy "ver conteos" on public.conteos for select to anon, authenticated using (true);
drop policy if exists "registrar conteos" on public.conteos;
create policy "registrar conteos" on public.conteos for insert to authenticated
    with check ((select privado.es_miembro()));
drop policy if exists "corregir conteos" on public.conteos;
create policy "corregir conteos" on public.conteos for update to authenticated
    using ((select privado.es_coordinador()) or ((select privado.es_miembro()) and creado_por = (select auth.uid())));
drop policy if exists "borrar conteos" on public.conteos;
create policy "borrar conteos" on public.conteos for delete to authenticated
    using ((select privado.es_coordinador()));

drop policy if exists "ver reportes" on public.reportes;
create policy "ver reportes" on public.reportes for select to anon, authenticated
    using (revisado or (select privado.es_miembro()));
drop policy if exists "enviar reportes" on public.reportes;
create policy "enviar reportes" on public.reportes for insert to anon, authenticated
    with check (not revisado);
drop policy if exists "revisar reportes" on public.reportes;
create policy "revisar reportes" on public.reportes for update to authenticated
    using ((select privado.es_miembro()));
drop policy if exists "borrar reportes" on public.reportes;
create policy "borrar reportes" on public.reportes for delete to authenticated
    using ((select privado.es_miembro()));

-- ---------- Fotos ----------
-- Bucket privado: una foto solo se ve cuando un miembro revisó su reporte.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reportes', 'reportes', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "subir fotos de reportes" on storage.objects;
create policy "subir fotos de reportes" on storage.objects for insert to anon, authenticated
    with check (bucket_id = 'reportes' and privado.sitio_existe((storage.foldername(name))[1]));
drop policy if exists "ver fotos de reportes" on storage.objects;
create policy "ver fotos de reportes" on storage.objects for select to anon, authenticated
    using (bucket_id = 'reportes' and ((select privado.es_miembro()) or privado.foto_revisada(name)));
drop policy if exists "borrar fotos de reportes" on storage.objects;
create policy "borrar fotos de reportes" on storage.objects for delete to authenticated
    using (bucket_id = 'reportes' and (select privado.es_miembro()));
