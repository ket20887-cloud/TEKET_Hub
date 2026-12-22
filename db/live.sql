-- Quiz Live ในห้องเรียน (ทำตามต้นแบบ QuizLive ล่าสุด) : รันหลัง schema.sql
-- คำถามเก็บเป็น jsonb [{type, seconds, key, min, max, min_label, max_label}]  (ไม่มีข้อความโจทย์/ชื่อตัวเลือก: ครูฉายโจทย์จากสไลด์ นักเรียนกดปุ่มสี)
--   type: quiz4 | true_false | quiz5_multi2 | type_answer | numeric | poll | scale
--   seconds = 0 คือไม่จำกัดเวลา  key = null คือยังไม่ตั้งเฉลย (ได้เฉพาะคะแนนกดตอบ)
-- คะแนนเกม (points) = คะแนนกดตอบ + round(คะแนนตอบถูก x สัดส่วนถูก x ตัวคูณความไว)  ตัวคูณ f = max(0.5, min(1, 1 - ms / (max(5000, ช่วงเวลาที่เปิด) x 1.6)))
-- คะแนน Quiz ของวิชา (เต็ม 10) = คะแนนเกมสะสมของนักเรียน / คะแนนเกมสะสมสูงสุดในห้องเดียวกัน x 10
--   นับเฉพาะคาบที่ติ๊ก counts จะเล่นกี่รอบก็ได้ ฐานคือคนที่ได้มากที่สุดในห้อง (private.live_quiz)

------------------------------------------------------------------ ตาราง
create table public.live_sessions (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null,
  room text not null default '',                 -- '' = ทุกห้องในวิชา ไม่งั้น 'ม.6/1'
  counts boolean not null default true,          -- นับเข้าคะแนน Quiz (เต็ม 10) ของวิชา
  manual boolean not null default false,        -- คาบสำหรับเช็คชื่อด้วยมืออย่างเดียว (ไม่ได้เล่น ไม่นับ Quiz)
  questions jsonb not null,
  current int not null default 1,
  state text not null default 'waiting' check (state in ('waiting','open','revealed')),
  status text not null default 'live' check (status in ('live','ended')),
  opened int[] not null default '{}',            -- ข้อที่เคยเปิดให้ตอบแล้ว
  opened_at timestamptz, end_at timestamptz,     -- end_at ว่างขณะเปิด = ไม่จำกัดเวลา
  pts_participate int not null default 10 check (pts_participate between 0 and 1000),
  pts_correct int not null default 10 check (pts_correct between 0 and 1000),
  speed boolean not null default true,
  group_count int not null default 0 check (group_count between 0 and 10),
  group_capacity int not null default 0,
  group_bonus int not null default 0 check (group_bonus between 0 and 1000),
  group_winners int[],
  created_at timestamptz not null default now()
);

create table public.live_players (
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  group_no int not null default 0,
  bonus int not null default 0,
  joined_at timestamptz not null default now(),
  primary key (session_id, sid)
);

create table public.live_answers (
  session_id uuid not null,
  sid text not null,
  q int not null,
  answer jsonb not null,
  correct boolean,
  points int not null default 0,
  grade_points numeric not null default 0,
  ms int not null default 0,
  dur int not null default 20000,               -- ช่วงเวลาที่ข้อเปิดอยู่ (มิลลิวินาที) ใช้คิดความไว
  manual boolean,                               -- ครูกดให้ถูก/ผิดเอง (ข้อพิมพ์คำตอบ) เฉลยใหม่ไม่ทับ
  primary key (session_id, sid, q),
  foreign key (session_id, sid) references public.live_players(session_id, sid) on delete cascade
);

-- ครูกดเช็คชื่อเองเป็นรายคน/รายคาบ (ทับค่าที่ระบบคิดจากจำนวนข้อที่ตอบ)
create table public.live_attendance (
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  present boolean not null,
  by_user uuid, at timestamptz not null default now(),
  primary key (session_id, sid)
);
create index on public.live_sessions (subject_id, created_at);
create index on public.live_players (sid);

do $$
declare t text;
begin
  foreach t in array array['live_sessions','live_players','live_answers','live_attendance'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

------------------------------------------------------------------ ฟังก์ชันภายใน
create function private.live_ms(p timestamptz) returns bigint language sql immutable set search_path = '' as $$
  select (extract(epoch from p) * 1000)::bigint
$$;

-- ตรวจและจัดรูปคำถาม (ครูส่งมา) ตัดช่องที่ไม่รู้จักทิ้ง (ไม่เก็บข้อความโจทย์ / ชื่อตัวเลือก)
create function private.live_question(q jsonb, p_no int) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_type text := coalesce(q->>'type', '');
  v_key jsonb := case when jsonb_typeof(q->'key') = 'object' then q->'key' end;
  v_out jsonb; v_sec int; v_min int; v_max int; v_values jsonb; v_c int;
  v_bad text := format('ข้อ %s: เฉลยไม่ถูกต้อง', p_no);
begin
  if v_type not in ('quiz4','true_false','quiz5_multi2','type_answer','numeric','poll','scale') then
    raise exception 'ข้อ %: ชนิดคำถามไม่ถูกต้อง', p_no;
  end if;
  v_sec := coalesce((q->>'seconds')::numeric, 20)::int;
  v_out := jsonb_build_object('type', v_type, 'seconds', case when v_sec <= 0 then 0 else greatest(5, least(600, v_sec)) end);

  if v_type = 'scale' then
    v_min := coalesce((q->>'min')::int, 1); v_max := coalesce((q->>'max')::int, 5);
    if v_min < 0 or v_max <= v_min or v_max - v_min > 10 then raise exception 'ข้อ %: ช่วงคะแนนไม่ถูกต้อง', p_no; end if;
    v_out := v_out || jsonb_build_object('min', v_min, 'max', v_max,
      'min_label', left(coalesce(q->>'min_label', ''), 60), 'max_label', left(coalesce(q->>'max_label', ''), 60));
  end if;

  if v_key is null or v_type in ('poll','scale') then
    v_key := null;
  elsif v_type in ('quiz4','true_false') then
    v_c := (v_key->>'choice')::int;
    if v_c is null or v_c < -1 or v_c > (case v_type when 'quiz4' then 3 else 1 end) then raise exception '%', v_bad; end if;
    v_key := jsonb_build_object('choice', v_c);
  elsif v_type = 'quiz5_multi2' then
    if coalesce(jsonb_typeof(v_key->'choices'), '') <> 'array' then raise exception '%', v_bad; end if;
    select coalesce(jsonb_agg(distinct x::int order by x::int), '[]') into v_values from jsonb_array_elements_text(v_key->'choices') x;
    if jsonb_array_length(v_values) not in (0, 2)
       or exists (select 1 from jsonb_array_elements_text(v_values) x where x::int not between 0 and 4) then
      raise exception 'ข้อ %: เลือกเฉลยให้ครบ 2 สี', p_no;
    end if;
    v_key := jsonb_build_object('choices', v_values);
  elsif v_type = 'type_answer' then
    if (v_key->>'all') = 'true' then
      v_key := '{"all": true}';
    else
      select jsonb_agg(left(trim(x), 200)) into v_values
        from jsonb_array_elements_text(case when jsonb_typeof(v_key->'values') = 'array' then v_key->'values' else '[]' end) x
       where trim(x) <> '';
      v_key := case when v_values is not null then jsonb_build_object('values', v_values) end;
    end if;
  else  -- numeric
    if coalesce(jsonb_typeof(v_key->'value'), 'null') = 'null' then
      v_key := null;
    elsif jsonb_typeof(v_key->'value') <> 'number' then
      raise exception '%', v_bad;
    else
      v_key := jsonb_build_object('value', v_key->'value', 'tol', abs(coalesce((v_key->>'tol')::numeric, 0)));
    end if;
  end if;
  return v_out || jsonb_build_object('key', v_key);
end $$;

create function private.live_questions(p jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_out jsonb;
begin
  if coalesce(jsonb_typeof(p), '') <> 'array' or jsonb_array_length(p) = 0 then raise exception 'ต้องมีคำถามอย่างน้อย 1 ข้อ'; end if;
  if jsonb_array_length(p) > 100 then raise exception 'ไม่เกิน 100 ข้อ'; end if;
  select jsonb_agg(private.live_question(e.val, e.ord::int) order by e.ord) into v_out
    from jsonb_array_elements(p) with ordinality e(val, ord);
  return v_out;
end $$;

create function private.live_scored(q jsonb) returns boolean language sql immutable set search_path = '' as $$
  select q->>'type' not in ('poll','scale') and coalesce(jsonb_typeof(q->'key'), 'null') = 'object'
$$;

-- ให้คะแนนคำตอบหนึ่งข้อ p_dur = ช่วงเวลาที่ข้อเปิดอยู่ (ms)
create function private.live_grade(q jsonb, a jsonb, pp int, pc int, p_speed boolean, p_ms int, p_dur int,
  out correct boolean, out points int, out grade_points numeric)
language plpgsql immutable set search_path = '' as $$
declare v_ratio numeric := 0; k jsonb := q->'key'; v_hit int; f numeric := 1;
begin
  points := pp; grade_points := pp; correct := null;
  if not private.live_scored(q) then return; end if;
  case q->>'type'
    when 'quiz4', 'true_false' then
      if (k->>'choice')::int = -1 or (a #>> '{}')::int = (k->>'choice')::int then v_ratio := 1; end if;
    when 'quiz5_multi2' then
      if jsonb_array_length(k->'choices') = 0 then v_ratio := 1;
      else
        select count(*) into v_hit from jsonb_array_elements(a) x where k->'choices' @> jsonb_build_array(x);
        v_ratio := case when v_hit >= 2 then 1 when v_hit = 1 then 0.5 else 0 end;
      end if;
    when 'type_answer' then
      if (k->>'all') = 'true' or exists (select 1 from jsonb_array_elements_text(k->'values') v
                                          where private.norm(v) = private.norm(a #>> '{}')) then v_ratio := 1; end if;
    when 'numeric' then
      if abs((a #>> '{}')::numeric - (k->>'value')::numeric) <= coalesce((k->>'tol')::numeric, 0) + 0.000001 then v_ratio := 1; end if;
    else null;
  end case;
  correct := v_ratio = 1;
  if v_ratio > 0 then
    if p_speed and p_ms > 0 then
      f := greatest(0.5, least(1, 1 - p_ms::numeric / (greatest(5000, p_dur) * 1.6)));
    end if;
    points := pp + round(pc * v_ratio * f)::int;
    grade_points := pp + pc * v_ratio;
  end if;
end $$;

-- คิดคะแนนข้อหนึ่งใหม่ (ข้อที่ครูกดให้ถูก/ผิดเอง manual ไม่ทับ)
-- ข้อปัจจุบันใช้ช่วงเวลาจริง end_at - opened_at (ครูเพิ่ม/ลดเวลาได้) ข้อเก่าใช้ช่วงที่จำไว้ในคำตอบ
create function private.live_regrade(p_session uuid, p_q int) returns void language sql security definer set search_path = '' as $$
  update public.live_answers a set correct = g.correct, points = g.points, grade_points = g.grade_points, dur = d.d
    from public.live_sessions s, public.live_answers o,
         lateral (select case when s.current = p_q and s.end_at is not null and s.opened_at is not null
                              then greatest(1000, (private.live_ms(s.end_at) - private.live_ms(s.opened_at))::int)
                              else o.dur end as d) d,
         lateral private.live_grade(s.questions -> (p_q - 1), o.answer, s.pts_participate, s.pts_correct, s.speed, o.ms, d.d) g
   where s.id = p_session and a.session_id = p_session and a.q = p_q and a.manual is null
     and o.session_id = a.session_id and o.sid = a.sid and o.q = a.q
$$;

-- ข้อที่กำลังเปิดรับคำตอบยังไม่นับคะแนน (กันเดาเฉลยจากคะแนน/อันดับ)
create function private.live_scores(p_session uuid) returns table (sid text, score bigint)
language sql stable security definer set search_path = '' as $$
  select p.sid, p.bonus + coalesce(sum(a.points), 0)
    from public.live_players p
    join public.live_sessions s on s.id = p.session_id
    left join public.live_answers a on a.session_id = p.session_id and a.sid = p.sid
         and not (s.status = 'live' and s.state = 'open' and a.q = s.current)
   where p.session_id = p_session
   group by p.sid, p.bonus
$$;

-- คะแนนเกมสะสมทุกคาบของวิชา
create function private.live_totals(p_subject uuid) returns table (sid text, score bigint)
language sql stable security definer set search_path = '' as $$
  select x.sid, sum(x.score)::bigint
    from public.live_sessions s, lateral private.live_scores(s.id) x
   where s.subject_id = p_subject
   group by x.sid
$$;

-- นักเรียนที่อยู่ในขอบเขตของคาบ (ลงวิชา และตรงห้องถ้าระบุ)
create function private.live_eligible(p_session uuid) returns table (sid text)
language sql stable security definer set search_path = '' as $$
  select st.sid from public.live_sessions s
    join public.enrollments e on e.subject_id = s.subject_id
    join public.students st on st.sid = e.sid
   where s.id = p_session and (s.room = '' or st.grade || '/' || st.room = s.room)
$$;

-- อันดับกลุ่ม: เฉลี่ยจำนวนข้อที่ตอบถูกต่อคน (ไม่นับโพล/มาตราส่วน และข้อที่ยังเปิดอยู่)
create function private.live_groups(p_session uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (select * from public.live_sessions where id = p_session),
  m as (
    select p.group_no, p.sid, p.bonus,
           count(a.q) filter (where a.correct) as right_n,
           coalesce(sum(a.points), 0) as pts
      from s join public.live_players p on p.session_id = s.id and p.group_no > 0
      left join public.live_answers a on a.session_id = s.id and a.sid = p.sid
           and not (s.status = 'live' and s.state = 'open' and a.q = s.current)
     group by p.group_no, p.sid, p.bonus),
  g as (
    select n as no, count(m.sid) as members, coalesce(sum(m.right_n), 0) as correct,
           coalesce(sum(m.pts + m.bonus), 0) as points,
           coalesce(round(sum(m.right_n)::numeric / nullif(count(m.sid), 0), 2), 0) as avg
      from s cross join generate_series(1, s.group_count) n
      left join m on m.group_no = n
     group by n)
  select coalesce(jsonb_agg(jsonb_build_object('no', g.no, 'members', g.members, 'correct', g.correct, 'points', g.points,
           'avg', g.avg, 'rank', 1 + (select count(*) from g o where o.members > 0 and o.avg > g.avg)) order by g.no), '[]')
    from g
$$;

-- มอบโบนัสให้กลุ่มที่ชนะ (กดซ้ำได้ ไม่บวกซ้อน) คืนรายชื่อกลุ่มที่ชนะ
create function private.live_award(p_session uuid) returns int[] language plpgsql security definer set search_path = '' as $$
declare s public.live_sessions; v_win int[];
begin
  select * into s from public.live_sessions where id = p_session;
  if s.group_count = 0 then return null; end if;
  update public.live_players set bonus = 0 where session_id = s.id;
  select coalesce(array_agg((g->>'no')::int order by (g->>'no')::int), '{}') into v_win
    from jsonb_array_elements(private.live_groups(s.id)) g
   where (g->>'rank')::int = 1 and (g->>'correct')::int > 0;
  update public.live_players set bonus = s.group_bonus where session_id = s.id and group_no = any(v_win);
  update public.live_sessions set group_winners = v_win where id = s.id;
  return v_win;
end $$;

-- จำนวนข้อที่ตอบแล้วในข้อที่ถามจริง (opened) ของคาบ
create function private.live_n(p_session uuid, p_sid text) returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.live_answers a join public.live_sessions s on s.id = a.session_id
   where a.session_id = p_session and a.sid = p_sid and a.q = any(s.opened)
$$;

-- มาเรียนหรือไม่ในคาบ: ครูกดเองก่อน ไม่งั้นต้องตอบ >= ครึ่งหนึ่ง (ปัดขึ้น) ของข้อที่ถามจริง และตัดสินเมื่อคาบจบแล้วเท่านั้น (ระหว่างคาบ = null)
create function private.live_present(p_session uuid, p_sid text) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select m.present from public.live_attendance m where m.session_id = p_session and m.sid = p_sid),
    (select case when s.status = 'ended' then cardinality(s.opened) > 0 and private.live_n(s.id, p_sid) >= ceil(cardinality(s.opened) * 0.5) end
       from public.live_sessions s where s.id = p_session))
$$;

------------------------------------------------------------------ เชื่อมกับสมุดคะแนนและหน้าแรก
-- คะแนน Quiz ของวิชา (เต็ม 10): คะแนนเกมสะสมของนักเรียนในคาบที่นับ เทียบกับคนที่ได้สูงสุดในห้องเดียวกัน
-- ข้อที่กำลังเปิดรับคำตอบยังไม่นับ (เหมือน live_scores) ไม่มีคาบที่นับเลย = null
create or replace function private.live_quiz(p_subject uuid, p_sid text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select grade, room from public.students where sid = p_sid),
  ses as (
    select s.id, s.status, s.state, s.current from public.live_sessions s, me
     where s.subject_id = p_subject and s.counts and (s.room = '' or s.room = me.grade || '/' || me.room)),
  mates as (
    select st.sid from public.students st
      join me on st.grade = me.grade and st.room = me.room
      join public.enrollments e on e.sid = st.sid and e.subject_id = p_subject),
  per as (
    select p.sid, p.bonus + coalesce(sum(a.points), 0) as pts
      from ses s
      join public.live_players p on p.session_id = s.id and p.sid in (select sid from mates)
      left join public.live_answers a on a.session_id = p.session_id and a.sid = p.sid
           and not (s.status = 'live' and s.state = 'open' and a.q = s.current)
     group by p.session_id, p.sid, p.bonus),
  tot as (select m.sid, coalesce(sum(per.pts), 0)::bigint as pts from mates m left join per on per.sid = m.sid group by m.sid)
  select case when not exists (select 1 from ses) then null else jsonb_build_object(
           'max', 10, 'points', t.pts, 'top', (select max(pts) from tot),
           'score', case when (select max(pts) from tot) > 0 then least(10, round(10 * t.pts::numeric / (select max(pts) from tot), 2)) else 0 end,
           'sessions', (select count(*) from ses),
           'rank', 1 + (select count(*) from tot o where o.pts > t.pts), 'of', (select count(*) from tot)) end
    from tot t where t.sid = p_sid
$$;

create or replace function private.live_cards(p_sid text, p_subject uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status,
           'joined', exists (select 1 from public.live_players p where p.session_id = s.id and p.sid = p_sid))
           order by s.created_at desc), '[]')
    from public.live_sessions s
    join public.students st on st.sid = p_sid and (s.room = '' or st.grade || '/' || st.room = s.room)
   where s.subject_id = p_subject and s.status = 'live' and s.created_at > now() - interval '12 hours'
$$;

create or replace function private.teacher_lives() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'subject_id', subject_id, 'title', title, 'status', status,
           'counts', counts) order by created_at desc), '[]')
    from public.live_sessions
$$;

------------------------------------------------------------------ นักเรียน
-- คาบที่นักเรียนคนนี้มีสิทธิ์เข้า
create function private.live_mine(p_sid text, p_session uuid) returns public.live_sessions
language plpgsql stable security definer set search_path = '' as $$
declare s public.live_sessions;
begin
  select x.* into s from public.live_sessions x
    join public.enrollments e on e.subject_id = x.subject_id and e.sid = p_sid
    join public.students st on st.sid = p_sid and (x.room = '' or st.grade || '/' || st.room = x.room)
   where x.id = p_session;
  if not found then raise exception 'ไม่พบห้องนี้ หรือคุณไม่ได้อยู่ในวิชา/ห้องที่เปิด'; end if;
  return s;
end $$;

create function public.live_join(p_token text, p_session uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); s public.live_sessions := private.live_mine(v_sid, p_session);
begin
  if s.status = 'live' then
    insert into public.live_players (session_id, sid) values (s.id, v_sid) on conflict do nothing;
  end if;
end $$;

-- หน้าจอนักเรียน: เรียกซ้ำเป็นระยะ ถ้าไม่มีอะไรเปลี่ยนจะตอบแค่ {same, now}
-- นักเรียนไม่เห็นข้อความโจทย์/ชื่อตัวเลือก (ไม่มีเก็บ) เห็นเฉลยเมื่อครูเฉลยแล้วเท่านั้น
create function public.live_state(p_token text, p_session uuid, p_known text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid text := private.sid_of(p_token); s public.live_sessions := private.live_mine(v_sid, p_session);
  p public.live_players; q jsonb; a public.live_answers; v_shown boolean; v_res jsonb; v_ver text;
  v_score bigint; v_rank jsonb; v_total jsonb; v_me jsonb;
begin
  select * into p from public.live_players where session_id = s.id and sid = v_sid;
  q := s.questions -> (s.current - 1);
  v_shown := s.state = 'revealed' or s.status = 'ended';
  if not v_shown then q := q - 'key'; end if;
  select * into a from public.live_answers where session_id = s.id and sid = v_sid and s.current = live_answers.q;

  select x.score into v_score from private.live_scores(s.id) x where x.sid = v_sid;
  select jsonb_build_object('rank', 1 + count(*) filter (where x.score > coalesce(v_score, 0)), 'of', count(*))
    into v_rank from private.live_scores(s.id) x;

  with mates as (
    select st.sid, coalesce(t.score, 0) as score
      from public.students me
      join public.students st on st.grade = me.grade and st.room = me.room
      join public.enrollments e on e.sid = st.sid and e.subject_id = s.subject_id
      left join private.live_totals(s.subject_id) t on t.sid = st.sid
     where me.sid = v_sid)
  select jsonb_build_object('score', m.score, 'rank', 1 + (select count(*) from mates where mates.score > m.score),
           'of', (select count(*) from mates))
    into v_total from mates m where m.sid = v_sid;

  select jsonb_build_object('sid', st.sid, 'name', st.prefix || st.first_name || ' ' || st.last_name, 'nick', st.nickname,
           'room', st.grade || '/' || st.room, 'no', st.no)
    into v_me from public.students st where st.sid = v_sid;

  v_res := jsonb_build_object(
    'session', jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'state', s.state, 'current', s.current,
      'count', jsonb_array_length(s.questions), 'end_at', private.live_ms(s.end_at), 'opened_at', private.live_ms(s.opened_at),
      'group_count', s.group_count, 'group_capacity', s.group_capacity, 'group_bonus', s.group_bonus,
      'group_winners', s.group_winners, 'counts', s.counts),
    'question', q,
    'me', v_me,
    'joined', p.sid is not null,
    'group', coalesce(p.group_no, 0),
    'bonus', coalesce(p.bonus, 0),
    -- ms = เวลาที่กดตอบ (บอกนักเรียนได้ทันที ไม่เกี่ยวกับเฉลย)
    'answer', case when a.sid is not null then jsonb_build_object('v', a.answer, 'ms', a.ms)
                   || case when v_shown then jsonb_build_object('correct', a.correct, 'points', a.points) else '{}' end end,
    'groups', case when s.group_count > 0 then private.live_groups(s.id) end,
    'score', coalesce(v_score, 0),
    'rank', case when p.sid is not null then v_rank end,
    'total', v_total,
    'quiz', case when s.status = 'ended' then private.live_quiz(s.subject_id, v_sid) end,
    'attend', case when s.status = 'ended' then jsonb_build_object('n', private.live_n(s.id, v_sid), 'asked', cardinality(s.opened), 'present', private.live_present(s.id, v_sid)) end);
  v_ver := md5(v_res::text);
  if v_ver = p_known then return jsonb_build_object('same', true, 'now', private.live_ms(clock_timestamp())); end if;
  return v_res || jsonb_build_object('v', v_ver, 'now', private.live_ms(clock_timestamp()));
end $$;

-- เลือกกลุ่ม: ใครกดก่อนได้ก่อน (ล็อกแถวคาบกันแย่งที่สุดท้ายพร้อมกัน)
create function public.live_pick_group(p_token text, p_session uuid, p_group int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); s public.live_sessions; v_mine int; v_taken int;
begin
  perform private.live_mine(v_sid, p_session);
  select * into s from public.live_sessions where id = p_session for update;
  if s.status <> 'live' or p_group is null or p_group < 1 or p_group > s.group_count then raise exception 'เลือกกลุ่มไม่ได้'; end if;
  select group_no into v_mine from public.live_players where session_id = s.id and sid = v_sid;
  if not found then raise exception 'ยังไม่ได้เข้าห้อง'; end if;
  if v_mine > 0 then return jsonb_build_object('ok', v_mine = p_group, 'reason', 'already', 'group', v_mine); end if;
  select count(*) into v_taken from public.live_players where session_id = s.id and group_no = p_group;
  if s.group_capacity > 0 and v_taken >= s.group_capacity then return jsonb_build_object('ok', false, 'reason', 'full'); end if;
  update public.live_players set group_no = p_group where session_id = s.id and sid = v_sid;
  return jsonb_build_object('ok', true, 'group', p_group);
end $$;

-- ส่งคำตอบ p_answer = {"v": ...} ครั้งเดียวต่อข้อ ไม่บอกผลจนกว่าครูจะเฉลย
create function public.live_answer(p_token text, p_session uuid, p_q int, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sid text := private.sid_of(p_token); s public.live_sessions; q jsonb; v jsonb := p_answer -> 'v';
  v_type text; v_txt text; v_group int; v_ms int; v_dur int; g record; v_n int;
  v_bad text := 'คำตอบไม่ถูกรูปแบบ';
begin
  perform private.live_mine(v_sid, p_session);
  select * into s from public.live_sessions where id = p_session for share;   -- ครูเฉลยต้องรอคำตอบที่กำลังบันทึก
  if s.status <> 'live' or s.state <> 'open' or s.current is distinct from p_q
     or (s.end_at is not null and clock_timestamp() > s.end_at + interval '1.5 seconds') then
    raise exception 'ข้อนี้ปิดรับคำตอบแล้ว';
  end if;
  select group_no into v_group from public.live_players where session_id = s.id and sid = v_sid;
  if not found then raise exception 'ยังไม่ได้เข้าห้อง'; end if;
  if s.group_count > 0 and v_group = 0 then raise exception 'เลือกกลุ่มก่อนตอบ'; end if;

  q := s.questions -> (p_q - 1); v_type := q->>'type'; v_txt := v #>> '{}';
  if v is null or length(v::text) > 500 then raise exception '%', v_bad; end if;
  if v_type in ('quiz4','poll','true_false','scale') then
    if jsonb_typeof(v) <> 'number' or v_txt !~ '^\d{1,3}$' then raise exception '%', v_bad; end if;
    if v_txt::int < (case when v_type = 'scale' then (q->>'min')::int else 0 end)
       or v_txt::int > (case v_type when 'scale' then (q->>'max')::int when 'true_false' then 1 else 3 end) then
      raise exception '%', v_bad;
    end if;
  elsif v_type = 'quiz5_multi2' then
    if jsonb_typeof(v) <> 'array' then raise exception '%', v_bad; end if;
    select count(distinct x::text) into v_n from jsonb_array_elements(v) x
     where jsonb_typeof(x) = 'number' and x::text ~ '^[0-4]$';
    if v_n <> 2 or jsonb_array_length(v) <> 2 then raise exception 'เลือกให้ครบ 2 สี'; end if;
  else
    v_txt := trim(coalesce(v_txt, ''));
    if jsonb_typeof(v) not in ('string','number') or v_txt = '' or length(v_txt) > 120 then raise exception '%', v_bad; end if;
    if v_type = 'numeric' and v_txt !~ '^-?(\d{1,15}(\.\d{0,10})?|\.\d{1,10})$' then raise exception 'ตอบเป็นตัวเลข'; end if;
    v := to_jsonb(v_txt);
  end if;

  v_ms := greatest(100, least(3600000, (extract(epoch from clock_timestamp() - s.opened_at) * 1000)::bigint))::int;
  v_dur := case when s.end_at is not null then greatest(1000, (private.live_ms(s.end_at) - private.live_ms(s.opened_at))::int)
                else greatest(1000, coalesce((q->>'seconds')::int, 20) * 1000) end;
  select * into g from private.live_grade(q, v, s.pts_participate, s.pts_correct, s.speed, v_ms, v_dur);
  insert into public.live_answers (session_id, sid, q, answer, correct, points, grade_points, ms, dur)
  values (s.id, v_sid, p_q, v, g.correct, g.points, g.grade_points, v_ms, v_dur)
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

------------------------------------------------------------------ ครู
create function public.teacher_live_data(p_subject uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  return jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'room', s.room, 'counts', s.counts,
        'status', s.status, 'created_at', s.created_at, 'count', jsonb_array_length(s.questions), 'opened', cardinality(s.opened),
        'players', (select count(*) from public.live_players p where p.session_id = s.id)) order by s.created_at desc)
      from public.live_sessions s where s.subject_id = p_subject and not s.manual), '[]'));
end $$;

-- เปิดคาบใหม่: คัดลอกจากคาบก่อน (ชนิด เฉลย เวลา) หรือสร้างข้อเปล่าตามจำนวน
create function public.teacher_live_create(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid; v_sub uuid := (p->>'subject_id')::uuid;
  v_q jsonb; v_room text := coalesce(p->>'room',''); v_groups int := coalesce(nullif(p->>'group_count','')::int, 0);
  v_people int; v_source uuid := nullif(p->>'source','')::uuid;
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'title'),'') = '' then raise exception 'กรอกชื่อคาบ / หัวข้อ'; end if;
  if v_groups = 1 or v_groups < 0 or v_groups > 10 then raise exception 'จำนวนกลุ่มต้องเป็น 2 ถึง 10'; end if;
  if v_source is not null then
    select questions into v_q from public.live_sessions where id = v_source and subject_id = v_sub;
    if v_q is null then raise exception 'ไม่พบคาบที่จะคัดลอกคำถาม'; end if;
  else
    select jsonb_agg(jsonb_build_object('type', coalesce(nullif(p->>'type',''),'quiz4'), 'seconds', coalesce(nullif(p->>'seconds','')::int, 20))) into v_q
      from generate_series(1, greatest(1, least(50, coalesce(nullif(p->>'count','')::int, 5))));
  end if;
  select count(*) into v_people from public.enrollments e join public.students st on st.sid = e.sid
   where e.subject_id = v_sub and (v_room = '' or st.grade || '/' || st.room = v_room);
  if v_people = 0 then raise exception 'ไม่มีนักเรียนที่ลงวิชานี้ในห้อง %', coalesce(nullif(v_room, ''), '(ทุกห้อง)'); end if;

  insert into public.live_sessions (subject_id, title, room, counts, questions, pts_participate, pts_correct, speed,
      group_count, group_capacity, group_bonus)
  values (v_sub, left(trim(p->>'title'), 200), v_room, coalesce((p->>'counts')::boolean, true), private.live_questions(v_q),
      coalesce(nullif(p->>'pts_participate','')::int, 10), coalesce(nullif(p->>'pts_correct','')::int, 10),
      coalesce((p->>'speed')::boolean, true), v_groups,
      case when v_groups > 0 and v_people > 0 then ceil(v_people::numeric / v_groups)::int else 0 end,
      case when v_groups > 0 then coalesce(nullif(p->>'group_bonus','')::int, 20) else 0 end)
  returning id into v_id;
  return v_id;
end $$;

create function public.teacher_live_state(p_id uuid, p_known text default '') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.live_sessions; v_res jsonb; v_ver text; v_type text;
begin
  perform private.require_teacher();
  select * into s from public.live_sessions where id = p_id;
  if not found then raise exception 'ไม่พบคาบนี้'; end if;
  v_type := s.questions -> (s.current - 1) ->> 'type';
  v_res := jsonb_build_object(
    'session', (to_jsonb(s) - 'end_at' - 'opened_at') || jsonb_build_object('end_at', private.live_ms(s.end_at), 'opened_at', private.live_ms(s.opened_at)),
    'eligible', (select count(*) from private.live_eligible(s.id)),
    'answered', (select count(*) from public.live_answers where session_id = s.id and q = s.current),
    'asked', cardinality(s.opened),
    'attend', case when s.status = 'ended' then (select jsonb_build_object('present', count(*) filter (where private.live_present(s.id, e.sid)),
        'absent', count(*) filter (where not private.live_present(s.id, e.sid))) from (select sid from private.live_eligible(s.id) union select sid from public.live_players where session_id = s.id) e) end,
    -- จำนวนคนตอบของแต่ละข้อ (แถบเลือกข้อ)
    'qcounts', coalesce((select jsonb_object_agg(t.q::text, t.n) from (
        select q, count(*) as n from public.live_answers where session_id = s.id group by q) t), '{}'),
    -- การกระจายคำตอบของข้อปัจจุบัน (คำตอบ, จำนวน)
    'spread', coalesce((select jsonb_agg(jsonb_build_array(t.v, t.n) order by t.n desc, t.v) from (
        select x.v, count(*) as n from public.live_answers a,
          lateral (select e #>> '{}' as v from jsonb_array_elements(case when v_type = 'quiz5_multi2' then a.answer else jsonb_build_array(a.answer) end) e) x
         where a.session_id = s.id and a.q = s.current
         group by x.v order by n desc limit 30) t), '[]'),
    -- ข้อพิมพ์คำตอบ / ตัวเลข: รายคำตอบ ให้ครูกดให้ถูกเองได้
    'responses', case when v_type in ('type_answer', 'numeric') then coalesce((select jsonb_agg(jsonb_build_object(
        'sid', st.sid, 'no', st.no, 'name', st.prefix || st.first_name || ' ' || st.last_name, 'v', a.answer, 'correct', a.correct,
        'manual', a.manual is not null) order by a.ms)
      from public.live_answers a join public.students st on st.sid = a.sid
     where a.session_id = s.id and a.q = s.current), '[]') end,
    'players', coalesce((select jsonb_agg(jsonb_build_object('sid', st.sid, 'no', st.no, 'room', st.grade || '/' || st.room,
        'name', st.prefix || st.first_name || ' ' || st.last_name, 'nickname', st.nickname, 'group', p.group_no, 'score', x.score,
        'n', private.live_n(s.id, p.sid), 'present', private.live_present(s.id, p.sid),
        'answered', exists (select 1 from public.live_answers a where a.session_id = s.id and a.sid = p.sid and a.q = s.current))
        order by x.score desc, st.grade, st.room, st.no, st.sid)
      from public.live_players p join public.students st on st.sid = p.sid
      join private.live_scores(s.id) x on x.sid = p.sid where p.session_id = s.id), '[]'),
    -- ยังไม่เข้าห้อง (นักเรียนในขอบเขตของคาบที่ไม่ได้เข้า)
    'absent', coalesce((select jsonb_agg(jsonb_build_object('sid', st.sid, 'no', st.no, 'room', st.grade || '/' || st.room,
        'name', st.prefix || st.first_name || ' ' || st.last_name, 'nickname', st.nickname, 'n', 0, 'present', private.live_present(s.id, st.sid))
        order by st.grade, st.room, st.no, st.sid)
      from private.live_eligible(s.id) e join public.students st on st.sid = e.sid
     where not exists (select 1 from public.live_players p where p.session_id = s.id and p.sid = e.sid)), '[]'),
    'groups', case when s.group_count > 0 then private.live_groups(s.id) end);
  v_ver := md5(v_res::text);
  if v_ver = p_known then return jsonb_build_object('same', true, 'now', private.live_ms(clock_timestamp())); end if;
  return v_res || jsonb_build_object('v', v_ver, 'now', private.live_ms(clock_timestamp()));
end $$;

-- คำสั่งคุมห้อง: open reveal reopen goto time preset key type add delete reset speed mark bonus group end
create function public.teacher_live_action(p_id uuid, p_action text, p_value jsonb default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare s public.live_sessions; v_q int; v_count int; v_new jsonb; v_sec int; v_o int; v_left int[]; v_ok boolean; v_type text;
begin
  perform private.require_teacher();
  select * into s from public.live_sessions where id = p_id for update;
  if not found then raise exception 'ไม่พบคาบนี้'; end if;
  if s.status = 'ended' and p_action not in ('key','bonus','mark') then raise exception 'คาบนี้จบแล้ว'; end if;
  v_count := jsonb_array_length(s.questions);

  if p_action = 'open' then
    if s.state = 'open' then return; end if;
    if s.current = any(s.opened) then raise exception 'ข้อนี้เปิดไปแล้ว ถ้าจะถามใหม่ให้กด "ล้างคำตอบข้อนี้" หรือ "เปิดให้ตอบอีกครั้ง"'; end if;
    v_sec := coalesce((p_value->>'seconds')::int, (s.questions -> (s.current - 1) ->> 'seconds')::int, 20);
    v_sec := case when v_sec <= 0 then 0 else greatest(5, least(600, v_sec)) end;
    update public.live_sessions set state = 'open', opened = s.opened || s.current,
      opened_at = clock_timestamp(), end_at = case when v_sec = 0 then null else clock_timestamp() + make_interval(secs => v_sec) end where id = s.id;
  elsif p_action = 'reopen' then
    -- เปิดข้อที่เฉลยแล้วให้ตอบอีกครั้ง: คำตอบเดิมอยู่ครบ คนที่ยังไม่ตอบตอบเพิ่มได้ในช่วงใหม่
    if s.state <> 'revealed' or not (s.current = any(s.opened)) then raise exception 'เปิดให้ตอบอีกครั้งได้เฉพาะข้อที่เฉลยแล้ว'; end if;
    v_sec := coalesce((p_value->>'seconds')::int, (s.questions -> (s.current - 1) ->> 'seconds')::int, 20);
    v_sec := case when v_sec <= 0 then 0 else greatest(5, least(600, v_sec)) end;
    update public.live_sessions set state = 'open', opened_at = clock_timestamp(),
      end_at = case when v_sec = 0 then null else clock_timestamp() + make_interval(secs => v_sec) end where id = s.id;
  elsif p_action = 'reveal' then
    if s.state = 'open' then
      update public.live_sessions set state = 'revealed' where id = s.id;
      perform private.live_regrade(s.id, s.current);
    end if;
  elsif p_action = 'goto' then
    v_q := (p_value->>'q')::int;
    if v_q is null or v_q < 1 or v_q > v_count then raise exception 'ไม่มีข้อนี้'; end if;
    update public.live_sessions set current = v_q, opened_at = null, end_at = null,
      state = case when v_q = any(s.opened) then 'revealed' else 'waiting' end
     where id = s.id and current <> v_q;
  elsif p_action = 'time' then
    update public.live_sessions set end_at = greatest(clock_timestamp(), end_at + make_interval(secs => greatest(-600, least(600, (p_value->>'add')::int))))
     where id = s.id and state = 'open' and end_at is not null;
  elsif p_action = 'preset' then
    -- ตั้งเวลานับถอยหลังใหม่ตอนเปิดอยู่: 0 = ไม่จำกัดเวลา
    v_sec := (p_value->>'seconds')::int;
    if v_sec is null or v_sec < 0 or v_sec > 600 then raise exception 'เวลาไม่ถูกต้อง'; end if;
    update public.live_sessions set end_at = case when v_sec = 0 then null else clock_timestamp() + make_interval(secs => v_sec) end
     where id = s.id and state = 'open';
  elsif p_action = 'key' then
    v_q := coalesce((p_value->>'q')::int, s.current);
    if v_q < 1 or v_q > v_count then raise exception 'ไม่มีข้อนี้'; end if;
    v_new := private.live_question((s.questions -> (v_q - 1)) || jsonb_build_object('key', p_value->'key'), v_q);
    update public.live_sessions set questions = jsonb_set(s.questions, array[(v_q - 1)::text], v_new) where id = s.id;
    perform private.live_regrade(s.id, v_q);
  elsif p_action = 'type' then
    -- เปลี่ยนชนิดคำตอบของข้อปัจจุบัน: เฉลยและคำตอบของข้อนี้ถูกล้าง เพราะรูปแบบคำตอบไม่เหมือนกัน
    v_type := p_value->>'type';
    v_new := private.live_question(jsonb_build_object('type', v_type, 'seconds', coalesce((s.questions -> (s.current - 1) ->> 'seconds')::int, 20)), s.current);
    delete from public.live_answers where session_id = s.id and q = s.current;
    update public.live_sessions set questions = jsonb_set(s.questions, array[(s.current - 1)::text], v_new),
      state = 'waiting', opened = array_remove(s.opened, s.current), opened_at = null, end_at = null where id = s.id;
  elsif p_action = 'add' then
    if v_count >= 100 then raise exception 'ไม่เกิน 100 ข้อ'; end if;
    v_new := private.live_question(jsonb_build_object('type', coalesce(p_value->>'type','quiz4'),
               'seconds', coalesce((p_value->>'seconds')::int, 20)), v_count + 1);
    update public.live_sessions set questions = s.questions || jsonb_build_array(v_new), current = v_count + 1,
      state = 'waiting', opened_at = null, end_at = null where id = s.id;
  elsif p_action = 'delete' then
    v_q := (p_value->>'q')::int;
    if v_q is null or v_q < 1 or v_q > v_count then raise exception 'ไม่มีข้อนี้'; end if;
    if v_count <= 1 then raise exception 'ต้องเหลืออย่างน้อย 1 ข้อ'; end if;
    delete from public.live_answers where session_id = s.id and q = v_q;
    -- เลื่อนเลขข้อของคำตอบข้างหลังลง 1 (สองขั้นเพื่อไม่ให้คีย์ชนกัน)
    update public.live_answers set q = -(q - 1) where session_id = s.id and q > v_q;
    update public.live_answers set q = -q where session_id = s.id and q < 0;
    select coalesce(array_agg(case when x > v_q then x - 1 else x end order by x), '{}') into v_left
      from unnest(s.opened) x where x <> v_q;
    v_o := least(case when s.current > v_q then s.current - 1 else s.current end, v_count - 1);
    update public.live_sessions set questions = (select jsonb_agg(e.val order by e.ord) from jsonb_array_elements(s.questions) with ordinality e(val, ord) where e.ord <> v_q),
      opened = v_left, current = v_o, opened_at = null, end_at = null,
      state = case when v_o = any(v_left) then 'revealed' else 'waiting' end where id = s.id;
  elsif p_action = 'reset' then
    delete from public.live_answers where session_id = s.id and q = s.current;
    update public.live_sessions set state = 'waiting', opened = array_remove(s.opened, s.current),
      opened_at = null, end_at = null where id = s.id;
  elsif p_action = 'speed' then
    update public.live_sessions set speed = coalesce((p_value->>'on')::boolean, not s.speed) where id = s.id;
    for v_o in select unnest(s.opened) loop perform private.live_regrade(s.id, v_o); end loop;
  elsif p_action = 'mark' then
    -- ข้อพิมพ์คำตอบ: ครูกดให้ถูก / ไม่ถูกเป็นรายคน
    if s.questions -> (s.current - 1) ->> 'type' <> 'type_answer' then raise exception 'ให้ถูกเองได้เฉพาะข้อพิมพ์คำตอบ'; end if;
    v_ok := (p_value->>'correct')::boolean;
    update public.live_answers set manual = v_ok, correct = v_ok, points = s.pts_participate + case when v_ok then s.pts_correct else 0 end,
      grade_points = s.pts_participate + case when v_ok then s.pts_correct else 0 end
     where session_id = s.id and sid = p_value->>'sid' and q = s.current;
  elsif p_action = 'end' then
    if s.group_count > 0 then perform private.live_award(s.id); end if;
    update public.live_sessions set status = 'ended', state = 'revealed', end_at = null where id = s.id;
  elsif p_action = 'bonus' then
    if s.group_count = 0 then raise exception 'คาบนี้ไม่ได้แข่งเป็นกลุ่ม'; end if;
    perform private.live_award(s.id);
  elsif p_action = 'group' then
    update public.live_players set group_no = 0, bonus = 0 where session_id = s.id and sid = p_value->>'sid';
  else
    raise exception 'ไม่รู้จักคำสั่ง';
  end if;
end $$;

create function public.teacher_live_delete(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  delete from public.live_sessions where id = p_id;
end $$;

-- ผลรายคนของคาบ (รวมคนที่ไม่ได้เข้าห้อง) สำหรับดูและส่งออก
create function public.teacher_live_report(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.live_sessions;
begin
  perform private.require_teacher();
  select * into s from public.live_sessions where id = p_id;
  if not found then raise exception 'ไม่พบคาบนี้'; end if;
  return jsonb_build_object('session', to_jsonb(s),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('sid', st.sid, 'no', st.no, 'room', st.grade || '/' || st.room,
        'name', st.prefix || st.first_name || ' ' || st.last_name, 'joined', p.sid is not null,
        'group', coalesce(p.group_no, 0), 'bonus', coalesce(p.bonus, 0),
        'score', coalesce((select sum(a.points) from public.live_answers a where a.session_id = s.id and a.sid = st.sid), 0) + coalesce(p.bonus, 0),
        'answers', coalesce((select jsonb_object_agg(a.q, jsonb_build_object('v', a.answer, 'correct', a.correct, 'points', a.points, 'ms', a.ms))
                               from public.live_answers a where a.session_id = s.id and a.sid = st.sid), '{}'))
        order by st.grade, st.room, st.no, st.sid)
      from (select sid from private.live_eligible(s.id) union select sid from public.live_players where session_id = s.id) e
      join public.students st on st.sid = e.sid
      left join public.live_players p on p.session_id = s.id and p.sid = st.sid), '[]'));
end $$;

-- สมุดพกคะแนนสะสมระยะยาวของวิชา: คะแนนเกมต่อคาบ การเข้าเรียน (joined) ร่วมตอบ ตอบถูก และคะแนน Quiz เต็ม 10 (quiz: score, points, top = ฐานของห้อง)
create function public.teacher_live_ledger(p_subject uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  return jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'created_at', created_at, 'counts', counts,
        'room', room, 'status', status, 'count', jsonb_array_length(questions)) order by created_at)
      from public.live_sessions where subject_id = p_subject and not manual), '[]'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('sid', st.sid, 'no', st.no, 'room', st.grade || '/' || st.room,
        'name', st.prefix || st.first_name || ' ' || st.last_name,
        'scores', coalesce((select jsonb_object_agg(s.id, x.score) from public.live_sessions s, lateral private.live_scores(s.id) x
                             where s.subject_id = p_subject and x.sid = st.sid), '{}'),
        -- เฉพาะคาบที่เปิดให้ห้องของนักเรียนคนนี้: true = เข้าเรียน
        'joined', coalesce((select jsonb_object_agg(s.id, exists (select 1 from public.live_players p where p.session_id = s.id and p.sid = st.sid))
                             from public.live_sessions s where s.subject_id = p_subject and not s.manual and (s.room = '' or s.room = st.grade || '/' || st.room)), '{}'),
        'answered', (select count(*) from public.live_answers a join public.live_sessions s on s.id = a.session_id
                      where s.subject_id = p_subject and a.sid = st.sid),
        'right', (select count(*) from public.live_answers a join public.live_sessions s on s.id = a.session_id
                   where s.subject_id = p_subject and a.sid = st.sid and a.correct),
        'quiz', private.live_quiz(p_subject, st.sid))
        order by st.grade, st.room, st.no, st.sid)
      from public.enrollments e join public.students st on st.sid = e.sid where e.subject_id = p_subject), '[]'));
end $$;

-- ตารางเช็คชื่อ: นักเรียน x คาบ ของวิชา (กรองห้องได้) present = null ระหว่างคาบยังไม่จบ manual = ครูกดเอง
create function public.teacher_live_attendance(p_subject uuid, p_room text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_room text := coalesce(p_room, '');
begin
  perform private.require_teacher();
  return jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'date', s.created_at, 'room', s.room,
        'status', s.status, 'asked', cardinality(s.opened), 'need', ceil(cardinality(s.opened) * 0.5)::int, 'manual', s.manual) order by s.created_at)
      from public.live_sessions s where s.subject_id = p_subject and (v_room = '' or s.room = '' or s.room = v_room)), '[]'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('sid', st.sid, 'no', st.no, 'room', st.grade || '/' || st.room,
        'name', st.prefix || st.first_name || ' ' || st.last_name,
        'cells', coalesce((select jsonb_object_agg(s.id, jsonb_build_object('n', private.live_n(s.id, st.sid),
            'present', private.live_present(s.id, st.sid),
            'manual', exists (select 1 from public.live_attendance m where m.session_id = s.id and m.sid = st.sid)))
          from public.live_sessions s where s.subject_id = p_subject and (s.room = '' or s.room = st.grade || '/' || st.room)
            and (v_room = '' or s.room = '' or s.room = v_room)), '{}'))
        order by st.grade, st.room, st.no, st.sid)
      from public.enrollments e join public.students st on st.sid = e.sid
     where e.subject_id = p_subject and (v_room = '' or st.grade || '/' || st.room = v_room)), '[]'));
end $$;

-- ครูกดเช็คชื่อเอง: p_present true/false หรือ null = ล้างกลับไปใช้ค่าที่ระบบคิด
create function public.teacher_live_attendance_set(p_session uuid, p_sid text, p_present boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  if not exists (select 1 from public.live_sessions s join public.enrollments e on e.subject_id = s.subject_id
                  where s.id = p_session and e.sid = p_sid) then raise exception 'ไม่พบนักเรียนในคาบ/วิชานี้'; end if;
  if p_present is null then
    delete from public.live_attendance where session_id = p_session and sid = p_sid;
  else
    insert into public.live_attendance (session_id, sid, present, by_user) values (p_session, p_sid, p_present, auth.uid())
    on conflict (session_id, sid) do update set present = excluded.present, by_user = excluded.by_user, at = now();
  end if;
end $$;

-- สร้างคาบเช็คชื่อด้วยมือ (ไม่ได้เล่น ไม่นับ Quiz) แล้วค่อยติ๊กมา/ขาดรายคน
create function public.teacher_live_attendance_session(p_subject uuid, p_room text, p_date date, p_title text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_room text := coalesce(p_room, '');
begin
  perform private.require_teacher();
  if coalesce(trim(p_title), '') = '' then raise exception 'กรอกชื่อคาบ'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'วันที่ไม่ถูกต้อง'; end if;
  if not exists (select 1 from public.enrollments e join public.students st on st.sid = e.sid
                  where e.subject_id = p_subject and (v_room = '' or st.grade || '/' || st.room = v_room)) then
    raise exception 'ไม่มีนักเรียนที่ลงวิชานี้ในห้องที่เลือก';
  end if;
  insert into public.live_sessions (subject_id, title, room, counts, manual, status, state, questions, created_at)
  values (p_subject, left(trim(p_title), 200), v_room, false, true, 'ended', 'revealed',
          '[{"type":"quiz4","seconds":20,"key":null}]', (p_date::timestamp + time '09:00') at time zone 'Asia/Bangkok')
  returning id into v_id;
  return v_id;
end $$;

-- การมาเรียนของนักเรียนคนที่ล็อกอิน แยกรายวิชา (มาเมื่อคาบจบแล้วและตอบ >= ครึ่งของข้อที่ถามจริง หรือครูกดให้)
create function public.live_my_attendance(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token);
begin
  return coalesce((select jsonb_agg(x order by x->>'code') from (
    select jsonb_build_object('id', sb.id, 'code', sb.code, 'name', sb.name,
      'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'date', s.created_at, 'asked', cardinality(s.opened),
          'n', private.live_n(s.id, v_sid), 'present', private.live_present(s.id, v_sid),
          'manual', exists (select 1 from public.live_attendance m where m.session_id = s.id and m.sid = v_sid)) order by s.created_at desc)
        from public.live_sessions s join public.students st on st.sid = v_sid
       where s.subject_id = sb.id and (s.room = '' or s.room = st.grade || '/' || st.room)
         and (s.status = 'ended' or exists (select 1 from public.live_players p where p.session_id = s.id and p.sid = v_sid))), '[]')) as x
    from public.enrollments e join public.subjects sb on sb.id = e.subject_id where e.sid = v_sid) t), '[]');
end $$;

-- ห้องรอของนักเรียน (#/live): คาบที่กำลังสดซึ่งนักเรียนคนนี้เข้าได้ (ลงวิชา + ตรงห้อง) ตอบสั้น ๆ ถ้าไม่มีอะไรเปลี่ยน
-- p_quiz = true ขอคะแนน Quiz ของทุกวิชาที่ลงไว้มาด้วย (หน้าจอขอตอนเข้าหน้า และหลังคาบจบ) ค่าเวอร์ชันไม่รวมคะแนน Quiz
create function public.live_find(p_token text, p_known text default '', p_quiz boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); v_res jsonb; v_ver text;
begin
  v_res := jsonb_build_object(
    'me', (select jsonb_build_object('name', st.prefix || st.first_name || ' ' || st.last_name, 'room', st.grade || '/' || st.room)
             from public.students st where st.sid = v_sid),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', sb.id, 'code', sb.code, 'name', sb.name) order by sb.sort, sb.code)
        from public.enrollments e join public.subjects sb on sb.id = e.subject_id where e.sid = v_sid), '[]'),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'subject_id', s.subject_id, 'subject', sb.name,
          'joined', exists (select 1 from public.live_players p where p.session_id = s.id and p.sid = v_sid)) order by s.created_at desc)
        from public.live_sessions s
        join public.enrollments e on e.subject_id = s.subject_id and e.sid = v_sid
        join public.subjects sb on sb.id = s.subject_id
        join public.students st on st.sid = v_sid and (s.room = '' or st.grade || '/' || st.room = s.room)
       where s.status = 'live' and s.created_at > now() - interval '12 hours'), '[]'),
    'quiz', case when p_quiz then coalesce((select jsonb_object_agg(e.subject_id, private.live_quiz(e.subject_id, v_sid))
        from public.enrollments e where e.sid = v_sid), '{}') end);
  v_ver := md5((v_res - 'quiz')::text);
  if v_ver = p_known and not p_quiz then return jsonb_build_object('same', true, 'now', private.live_ms(clock_timestamp())); end if;
  return v_res || jsonb_build_object('v', v_ver, 'now', private.live_ms(clock_timestamp()));
end $$;

------------------------------------------------------------------ สิทธิ์เรียกฟังก์ชัน
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'public' and p.proname ~ '^(live_|teacher_live_)')
               or (n.nspname = 'private' and p.proname ~ '^(live_|teacher_lives)') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then
      execute format('grant execute on function %s to %s', f.sig,
        case when f.proname like 'teacher\_%' then 'authenticated' else 'anon, authenticated' end);
    end if;
  end loop;
end $$;
