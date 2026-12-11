-- Emaús · CINEMINHA: guarda só a SESSÃO atual (1 linha). Play/pause/posição e chat viajam por WebRTC/Ably, sem passar pelo banco.
-- Rode DEPOIS do emaus.sql e do emaus_eventos.sql (usa emaus_trash, emaus_is_editor e emaus_notify). Seguro rodar de novo.
--
-- • Só editor (emaus_is_editor) inicia/encerra a sessão.
--   - SESSÃO IMEDIATA: ao colocar o link, a sessão começa em 5 minutos (start_at, horário do servidor) e todos recebem
--     a notificação "Cineminha Emaús · Uma sessão foi iniciada! Traga a pipoca!".
--   - FILME PROGRAMADO ("Programar"): título, imagem (opcional), sinopse e data/hora. start_at = data/hora do filme.
--     Até 5 min antes, o app mostra o "em cartaz" (imagem 16:9 + contagem em D/H/M + sinopse). Nos últimos 5 min volta à
--     tela normal (contagem regressiva e depois o filme). Todos recebem a notificação "Em cartaz: <título> · dd/mm às hh:mm".
-- • O app lê 1 vez ao abrir (cache de 5 min) e devolve também o relógio do servidor (para a contagem bater em todos os aparelhos)
--   e a lista de hosts (editores), de quem os aparelhos aceitam os comandos de play/pause/seek.
-- • Sessão some sozinha 12 h depois do início (start_at) sem ser encerrada ("Em sessão" / "Em cartaz" some).
create table if not exists public.emaus_cinema (
  id       smallint primary key default 1 check (id = 1),
  video    text,
  ver      integer     not null default 0,
  set_by   uuid,
  set_at   timestamptz not null default now()
);
alter table public.emaus_cinema add column if not exists start_at timestamptz;
alter table public.emaus_cinema add column if not exists sched    boolean not null default false;
alter table public.emaus_cinema add column if not exists title    text;
alter table public.emaus_cinema add column if not exists img      text;
alter table public.emaus_cinema add column if not exists syn      text;
alter table public.emaus_cinema enable row level security;
revoke all on public.emaus_cinema from anon, authenticated;
insert into public.emaus_cinema (id) values (1) on conflict (id) do nothing;
drop function if exists public.emaus_cine_can_edit(uuid);
drop function if exists public.emaus_cine_set(uuid, uuid, text);          -- assinatura antiga (sem programação)

create or replace function public.emaus_cine_get(p_id uuid, p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.emaus_cinema%rowtype; v_live boolean;
begin
  perform public.emaus_auth(p_id, p_token);
  select * into r from public.emaus_cinema where id = 1;
  v_live := r.video is not null and coalesce(r.start_at, r.set_at) > now() - interval '12 hours';
  return jsonb_build_object('ok', true,
    'video',  case when v_live then r.video end,
    'ver',    coalesce(r.ver, 0),
    'start',  case when v_live then (extract(epoch from r.start_at) * 1000)::bigint end,
    'sch',    v_live and r.sched,
    'title',  case when v_live and r.sched then r.title end,
    'img',    case when v_live and r.sched then r.img end,
    'syn',    case when v_live and r.sched then r.syn end,
    'now',    (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hosts',  coalesce((select jsonb_agg(m.id) from public.emaus_members m where m.editor), '[]'::jsonb),
    'editor', public.emaus_is_editor(p_id));
end $$;
revoke all on function public.emaus_cine_get(uuid, uuid) from public;
grant execute on function public.emaus_cine_get(uuid, uuid) to anon, authenticated;

create or replace function public.emaus_cine_set(
  p_id uuid, p_token uuid, p_video text,
  p_title text default null, p_img text default null, p_syn text default null, p_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v text := btrim(coalesce(p_video, ''));
  t text := left(btrim(coalesce(p_title, '')), 80);
  im text := btrim(coalesce(p_img, ''));
  sy text := left(btrim(coalesce(p_syn, '')), 600);
  sc boolean := (p_at is not null);
  v_old text;
  r public.emaus_cinema%rowtype;
begin
  perform public.emaus_auth(p_id, p_token);
  if not public.emaus_is_editor(p_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- YouTube: 11 caracteres. Google Drive: "gd:" + id do arquivo (até 6 cópias do mesmo filme, separadas por espaço).
  if v <> '' and v !~ '^([A-Za-z0-9_-]{11}|gd:[A-Za-z0-9_-]{15,80}( gd:[A-Za-z0-9_-]{15,80}){0,5})$' then raise exception 'invalid video'; end if;
  if v = '' then sc := false; end if;
  if sc then
    if t = '' then raise exception 'invalid title'; end if;
    if p_at < now() + interval '1 minute' or p_at > now() + interval '1 year' then raise exception 'invalid time'; end if;
    if im <> '' and (length(im) > 400 or im !~ '^https://res\.cloudinary\.com/dbrghqhqy/') then raise exception 'invalid image'; end if;
  end if;
  select img into v_old from public.emaus_cinema where id = 1;
  update public.emaus_cinema
     set video = nullif(v, ''), ver = ver + 1, set_by = p_id, set_at = now(),
         sched = sc,
         title = case when sc then t end,
         img   = case when sc and im <> '' then im end,
         syn   = case when sc and sy <> '' then sy end,
         start_at = case when v = '' then null when sc then p_at else now() + interval '5 minutes' end
   where id = 1
  returning * into r;
  -- a imagem anterior (sessão encerrada ou trocada) vai para a lixeira; a Edge Function delete-cloudinary-image (caminho do Emaús) apaga do Cloudinary
  if v_old is not null and v_old is distinct from r.img then
    insert into public.emaus_trash (member_id, url) values (p_id, v_old) on conflict do nothing;
  end if;
  if v <> '' then
    if sc then
      perform public.emaus_notify('cinema', 'Cineminha Emaús',
        'Em cartaz: ' || t || ' · ' || to_char(p_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'),
        '/emaus.html#cineminha', p_id);
    else
      perform public.emaus_notify('cinema', 'Cineminha Emaús', 'Uma sessão foi iniciada! Traga a pipoca!', '/emaus.html#cineminha', p_id);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'video', r.video, 'ver', r.ver,
    'start', (extract(epoch from r.start_at) * 1000)::bigint,
    'sch',   r.sched, 'title', r.title, 'img', r.img, 'syn', r.syn,
    'now',   (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hosts', coalesce((select jsonb_agg(m.id) from public.emaus_members m where m.editor), '[]'::jsonb),
    'editor', true);
end $$;
revoke all on function public.emaus_cine_set(uuid, uuid, text, text, text, text, timestamptz) from public;
grant execute on function public.emaus_cine_set(uuid, uuid, text, text, text, text, timestamptz) to anon, authenticated;
notify pgrst, 'reload schema';
