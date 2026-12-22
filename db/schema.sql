-- HUB รายวิชา : โครงสร้างฐานข้อมูล (ไม่มีข้อมูลนักเรียน ไม่มีเฉลย)
-- หลักการ: ทุกตารางปิดสนิท (RLS เปิด ไม่มี policy) หน้าเว็บเข้าถึงได้ผ่านฟังก์ชันเท่านั้น
-- นักเรียนใช้ token จาก student_login / ครูใช้บัญชี Supabase Auth ที่อยู่ในตาราง teachers

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

------------------------------------------------------------------ ตาราง
create table public.teachers (user_id uuid primary key references auth.users(id) on delete cascade);

create table public.settings (id int primary key default 1 check (id = 1), data jsonb not null default '{}');
insert into public.settings (id, data) values (1, '{"site":"Physics Hub","teacher":"","quote":"","line":""}');

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  code text not null, name text not null,
  credit text not null default '', color text not null default '#4f93d9',
  sort int not null default 0,
  show_grade boolean not null default false,
  show_rank boolean not null default false
);

create table public.students (
  sid text primary key check (sid ~ '^[0-9]{5}$'),
  cid_hash text not null,               -- เก็บเลขบัตรแบบเข้ารหัสทางเดียว อ่านกลับไม่ได้
  no int, grade text not null default '', room text not null default '',
  prefix text not null default '', first_name text not null, last_name text not null default '',
  nickname text not null default '',
  fails int not null default 0, locked_until timestamptz
);

create table public.enrollments (
  subject_id uuid not null references public.subjects(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  primary key (subject_id, sid)
);

create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null, description text not null default '',
  max_attempts int not null default 2 check (max_attempts between 1 and 20),
  status text not null default 'draft' check (status in ('draft','open','closed')),
  created_at timestamptz not null default now()
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  sort int not null default 0,
  title text not null, prompt text not null default '',
  lab jsonb not null default '{"kind":"none"}',   -- none | file (แลบสำเร็จรูป) | html (โค้ดที่ครูวาง)
  parts jsonb not null,                            -- ช่องคำตอบที่นักเรียนเห็น
  key jsonb not null                               -- เฉลย: ส่งให้ครูเท่านั้น
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  period int not null check (period between 1 and 4),
  title text not null, max_score numeric not null check (max_score > 0),
  due date, description text not null default '',
  video_id uuid,                                   -- ผูกกับวิดีโอควิซ (ตารางอยู่ใน video.sql)
  visible boolean not null default true,
  sort int not null default 0
);

-- รายการคะแนนหนึ่งรายการดึงคะแนนจากแบบทดสอบได้หลายชุด
create table public.item_quizzes (
  item_id uuid not null references public.items(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  points int not null default 1 check (points between 1 and 100),   -- คะแนนที่แบบทดสอบชุดนี้ให้กับรายการ (จำนวนเต็ม)
  primary key (item_id, quiz_id)
);

create table public.scores (
  item_id uuid not null references public.items(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  score numeric not null check (score >= 0),
  primary key (item_id, sid)
);

create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  no int not null,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  answers jsonb not null default '{}',
  score numeric, max_score numeric,
  unique (quiz_id, sid, no)
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('news','event')),
  title text not null, body text not null default '', link text not null default '',
  event_date date,
  subject_id uuid references public.subjects(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table private.sessions (
  token_hash bytea primary key,
  sid text not null references public.students(sid) on delete cascade,
  expires_at timestamptz not null
);

create index on public.enrollments (sid);
create index on public.quizzes (subject_id);
create index on public.questions (quiz_id, sort);
create index on public.items (subject_id);
create index on public.item_quizzes (quiz_id);
create index on public.scores (sid);
create index on public.attempts (sid);
create index on public.posts (subject_id);
create index on private.sessions (sid);

do $$
declare t text;
begin
  foreach t in array array['teachers','settings','subjects','students','enrollments','quizzes','questions','items','item_quizzes','scores','attempts','posts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

------------------------------------------------------------------ ฟังก์ชันภายใน
create function private.require_teacher() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.teachers where user_id = (select auth.uid())) then
    raise exception 'เฉพาะครูผู้สอน' using errcode = '42501';
  end if;
end $$;

create function private.sid_of(p_token text) returns text language plpgsql stable security definer set search_path = '' as $$
declare v_sid text;
begin
  select sid into v_sid from private.sessions
   where token_hash = extensions.digest(coalesce(p_token,''), 'sha256') and expires_at > now();
  if v_sid is null then raise exception 'หมดเวลาเข้าใช้ กรุณาเข้าสู่ระบบใหม่' using errcode = '28000'; end if;
  return v_sid;
end $$;

-- จุดเชื่อมของวิดีโอควิซ (video.sql) และควิซสด (live.sql): ไฟล์เหล่านั้นเขียนทับฟังก์ชันว่างชุดนี้
-- video_ratio = สัดส่วนคะแนนที่ได้ 0..1 (null = ยังไม่มีคะแนน) ตอนนี้หน้าเว็บไม่ให้ผูกวิดีโอกับรายการคะแนน (ครูสั่ง 22 ธ.ค. 2569)
create function private.video_ratio(p_video uuid, p_sid text) returns numeric language sql stable security definer set search_path = '' as $$ select null::numeric $$;
-- live_quiz = {score 0..10, max 10, points, top, sessions, rank, of} หรือ null ถ้ายังไม่มีคาบ
create function private.live_quiz(p_subject uuid, p_sid text) returns jsonb language sql stable security definer set search_path = '' as $$ select null::jsonb $$;
-- คะแนนเต็มของแต่ละช่วง (คงที่): ก่อนกลางภาค 20 · กลางภาค 20 · หลังกลางภาค 30 · ปลายภาค 30  + Quiz 10 = 110
create function private.period_max(p int) returns numeric language sql immutable set search_path = '' as $$
  select case p when 1 then 20 when 2 then 20 else 30 end
$$;
create function private.video_cards(p_sid text, p_subject uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select '[]'::jsonb $$;
create function private.live_cards(p_sid text, p_subject uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select '[]'::jsonb $$;
create function private.teacher_videos() returns jsonb language sql stable security definer set search_path = '' as $$ select '[]'::jsonb $$;
create function private.teacher_lives() returns jsonb language sql stable security definer set search_path = '' as $$ select '[]'::jsonb $$;

create function private.quiz_points(p_quiz uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum((p->>'points')::numeric), 0) from public.questions q, jsonb_array_elements(q.parts) p where q.quiz_id = p_quiz
$$;

-- คะแนนของรายการหนึ่ง: คะแนนที่ครูกรอกมาก่อน ถ้าไม่มี ใช้คะแนนจากแบบทดสอบที่ติ๊กไว้ (ครั้งดีที่สุดของแต่ละชุด รวมตามน้ำหนักคะแนนของชุด) หรือวิดีโอควิซ
create function private.item_score(p_item uuid, p_sid text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.score from public.scores s where s.item_id = i.id and s.sid = p_sid),
    (select sum(round(coalesce(b.ratio, 0) * b.pts))
       from (select iq.points as pts,
                    (select max(a.score / nullif(a.max_score, 0)) from public.attempts a
                      where a.quiz_id = iq.quiz_id and a.sid = p_sid and a.submitted_at is not null) as ratio
               from public.item_quizzes iq where iq.item_id = i.id) b
      having bool_or(b.ratio is not null)),
    round(private.video_ratio(i.video_id, p_sid) * i.max_score, 2)
  )
  from public.items i where i.id = p_item
$$;

create function private.totals(p_subject uuid) returns table (sid text, room_key text, total numeric)
language sql stable security definer set search_path = '' as $$
  select s.sid, s.grade || '/' || s.room,
         coalesce((select sum(private.item_score(i.id, s.sid)) from public.items i where i.subject_id = p_subject and i.visible), 0)
           + coalesce((private.live_quiz(p_subject, s.sid) ->> 'score')::numeric, 0)
    from public.enrollments e join public.students s on s.sid = e.sid
   where e.subject_id = p_subject
$$;

create function private.grade_of(p_pct numeric) returns text language sql immutable set search_path = '' as $$
  select case when p_pct >= 80 then '4' when p_pct >= 75 then '3.5' when p_pct >= 70 then '3'
              when p_pct >= 65 then '2.5' when p_pct >= 60 then '2' when p_pct >= 55 then '1.5'
              when p_pct >= 50 then '1' else '0' end
$$;

create function private.norm(p text) returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(coalesce(p, ''), '\s+', '', 'g'))
$$;

-- ให้คะแนนช่องคำตอบหนึ่งช่อง
create function private.grade_part(p_part jsonb, p_key jsonb, p_ans jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare
  v_pts numeric := coalesce((p_part->>'points')::numeric, 0);
  v_txt text := p_ans #>> '{}';
  v_pick int; v_hit int;
begin
  if p_ans is null or p_key is null then return 0; end if;
  case p_part->>'type'
    when 'numeric' then
      if jsonb_typeof(p_ans) not in ('string','number') or v_txt !~ '^\s*-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?\s*$' then return 0; end if;
      if abs(v_txt::numeric - (p_key->>'value')::numeric) <= coalesce((p_key->>'tol')::numeric, 0) then return v_pts; end if;
    when 'choice' then
      if v_txt = p_key->>'value' then return v_pts; end if;
    when 'text' then
      if private.norm(v_txt) <> '' and exists (select 1 from jsonb_array_elements_text(p_key->'values') k where private.norm(k) = private.norm(v_txt)) then return v_pts; end if;
    when 'multi' then
      if jsonb_typeof(p_ans) <> 'array' then return 0; end if;
      v_pick := jsonb_array_length(p_key->'values');
      if v_pick = 0 or (select count(distinct x) from jsonb_array_elements_text(p_ans) x) > v_pick then return 0; end if;
      select count(distinct x) into v_hit from jsonb_array_elements_text(p_ans) x
        where x in (select jsonb_array_elements_text(p_key->'values'));
      return round(v_pts * v_hit / v_pick, 2);
    else return 0;
  end case;
  return 0;
end $$;


------------------------------------------------------------------ หน้าสาธารณะ
create function public.public_home() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'settings', (select data from public.settings where id = 1),
    'posts', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from
               (select id, kind, title, body, link, event_date, created_at from public.posts
                 where subject_id is null order by created_at desc limit 60) p), '[]'))
$$;

------------------------------------------------------------------ นักเรียน
create function public.student_login(p_sid text, p_cid text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.students; v_token text;
begin
  select * into s from public.students where sid = p_sid for update;
  if not found then return jsonb_build_object('error','invalid'); end if;
  if s.locked_until > now() then return jsonb_build_object('error','locked'); end if;
  if s.cid_hash is distinct from extensions.crypt(upper(regexp_replace(coalesce(p_cid,''), '[\s-]', '', 'g')), s.cid_hash) then
    update public.students set
      fails = case when fails >= 4 then 0 else fails + 1 end,
      locked_until = case when fails >= 4 then now() + interval '15 minutes' else null end
    where sid = p_sid;
    return jsonb_build_object('error','invalid');
  end if;
  update public.students set fails = 0, locked_until = null where sid = p_sid;
  delete from private.sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into private.sessions values (extensions.digest(v_token, 'sha256'), p_sid, now() + interval '12 hours');
  return jsonb_build_object('token', v_token);
end $$;

create function public.student_logout(p_token text) returns void language sql security definer set search_path = '' as $$
  delete from private.sessions where token_hash = extensions.digest(coalesce(p_token,''), 'sha256')
$$;

create function public.student_home(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); v_room text; r record; v_subjects jsonb := '[]'; v_items jsonb; v_quizzes jsonb;
        v_total numeric; v_max numeric; v_stats jsonb; v_quiz jsonb; v_assessed numeric; v_items_total numeric; v_exp numeric;
begin
  select grade || '/' || room into v_room from public.students where sid = v_sid;
  for r in select sub.* from public.subjects sub join public.enrollments e on e.subject_id = sub.id and e.sid = v_sid order by sub.sort, sub.code loop
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'period', i.period, 'title', i.title, 'max', i.max_score,
             'due', i.due, 'description', i.description, 'quiz_ids', coalesce((select jsonb_agg(q.quiz_id) from public.item_quizzes q where q.item_id = i.id), '[]'), 'video_id', i.video_id, 'score', private.item_score(i.id, v_sid))
             order by i.period, i.sort, i.title), '[]'),
           coalesce(sum(private.item_score(i.id, v_sid)), 0), coalesce(sum(i.max_score), 0)
      into v_items, v_total, v_max
      from public.items i where i.subject_id = r.id and i.visible;
    -- รวมคะแนน Quiz Live (เต็ม 10) และตั้งคะแนนเต็มรวมคงที่ 100 + 10
    v_quiz := private.live_quiz(r.id, v_sid);
    v_items_total := v_total;
    v_total := v_total + coalesce((v_quiz ->> 'score')::numeric, 0);
    -- แสดงคะแนนเต็ม 100 แต่รวมทุกส่วน (Quiz Live เป็นคะแนนเสริม รวมได้เกิน 100)
    v_max := 100;
    -- เกรดที่คาดว่าจะได้: อัตราส่วนคะแนนที่ได้ต่อคะแนนเต็มของรายการที่มีคะแนนแล้ว x 100 + คะแนน Quiz Live
    select coalesce(sum((x->>'max')::numeric) filter (where x->>'score' is not null), 0) into v_assessed
      from jsonb_array_elements(v_items) x;
    v_exp := case when v_assessed > 0 then round(v_items_total / v_assessed * 100 + coalesce((v_quiz ->> 'score')::numeric, 0), 2) end;

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', q.id, 'title', q.title, 'description', q.description, 'status', q.status, 'max_attempts', q.max_attempts,
             'questions', (select count(*) from public.questions x where x.quiz_id = q.id), 'points', private.quiz_points(q.id),
             'resume', exists (select 1 from public.attempts a where a.quiz_id = q.id and a.sid = v_sid and a.submitted_at is null),
             'attempts', coalesce((select jsonb_agg(jsonb_build_object('no', a.no, 'score', a.score, 'max', a.max_score,
                            'seconds', round(extract(epoch from a.submitted_at - a.started_at)), 'at', a.submitted_at) order by a.no)
                          from public.attempts a where a.quiz_id = q.id and a.sid = v_sid and a.submitted_at is not null), '[]'))
             order by q.created_at), '[]')
      into v_quizzes from public.quizzes q
     where q.subject_id = r.id and (q.status = 'open' or (q.status = 'closed' and exists
           (select 1 from public.attempts a where a.quiz_id = q.id and a.sid = v_sid)));

    v_stats := null;
    if r.show_rank then
      with t as (select * from private.totals(r.id) x where x.room_key = v_room),
           ranked as (select sid, rank() over (order by total desc) rk from t)
      select jsonb_build_object('rank', (select rk from ranked where sid = v_sid), 'of', count(*),
               'max', max(total), 'min', min(total), 'mean', round(avg(total), 2), 'sd', round(stddev_pop(total), 2))
        into v_stats from t;
    end if;

    v_subjects := v_subjects || jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'credit', r.credit, 'color', r.color,
      'items', v_items, 'total', v_total, 'max', v_max, 'quizzes', v_quizzes, 'stats', v_stats,
      'videos', private.video_cards(v_sid, r.id), 'lives', private.live_cards(v_sid, r.id), 'quiz', v_quiz,
      'grade', private.grade_of(v_total), 'expected_pct', v_exp, 'expected_grade', case when v_exp is not null then private.grade_of(v_exp) end);
  end loop;

  return jsonb_build_object(
    'student', (select jsonb_build_object('sid', sid, 'no', no, 'grade', grade, 'room', room, 'prefix', prefix,
                  'first_name', first_name, 'last_name', last_name, 'nickname', nickname) from public.students where sid = v_sid),
    'settings', (select data from public.settings where id = 1),
    'subjects', v_subjects,
    'posts', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from
              (select id, kind, title, body, link, event_date, subject_id, created_at from public.posts
                where subject_id is null or subject_id in (select subject_id from public.enrollments where sid = v_sid)
                order by created_at desc limit 80) p), '[]'));
end $$;

-- เริ่มทำ หรือกลับมาทำต่อ (นับครั้งตั้งแต่กดเริ่ม เวลาเดินจากเซิร์ฟเวอร์)
create function public.quiz_start(p_token text, p_quiz uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); q public.quizzes; a public.attempts; v_n int;
begin
  perform 1 from public.students where sid = v_sid for update;   -- กันกดซ้อนสองครั้ง
  select z.* into q from public.quizzes z
    join public.enrollments e on e.subject_id = z.subject_id and e.sid = v_sid where z.id = p_quiz;
  if not found or q.status <> 'open' then raise exception 'แบบทดสอบนี้ยังไม่เปิดให้ทำ'; end if;
  if not exists (select 1 from public.questions where quiz_id = p_quiz) then raise exception 'แบบทดสอบนี้ยังไม่มีคำถาม'; end if;
  select * into a from public.attempts where quiz_id = p_quiz and sid = v_sid and submitted_at is null order by no desc limit 1;
  if not found then
    select count(*) into v_n from public.attempts where quiz_id = p_quiz and sid = v_sid;
    if v_n >= q.max_attempts then raise exception 'ทำครบ % ครั้งแล้ว', q.max_attempts; end if;
    insert into public.attempts (quiz_id, sid, no) values (p_quiz, v_sid, v_n + 1) returning * into a;
  end if;
  return jsonb_build_object('attempt_id', a.id, 'no', a.no, 'started_at', a.started_at, 'now', now(), 'answers', a.answers,
    'quiz', jsonb_build_object('id', q.id, 'title', q.title, 'max_attempts', q.max_attempts),
    'questions', (select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'prompt', x.prompt, 'lab', x.lab, 'parts', x.parts)
                   order by x.sort, x.id) from public.questions x where x.quiz_id = p_quiz));
end $$;

create function public.quiz_save(p_token text, p_attempt uuid, p_answers jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token);
begin
  if jsonb_typeof(p_answers) <> 'object' or length(p_answers::text) > 30000 then raise exception 'คำตอบไม่ถูกรูปแบบ'; end if;
  update public.attempts set answers = p_answers where id = p_attempt and sid = v_sid and submitted_at is null;
end $$;

create function public.quiz_submit(p_token text, p_attempt uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_sid text := private.sid_of(p_token); a public.attempts; v_score numeric; v_max numeric;
begin
  if jsonb_typeof(p_answers) <> 'object' or length(p_answers::text) > 30000 then raise exception 'คำตอบไม่ถูกรูปแบบ'; end if;
  select * into a from public.attempts where id = p_attempt and sid = v_sid for update;
  if not found then raise exception 'ไม่พบการทำแบบทดสอบนี้'; end if;
  if a.submitted_at is null then
    select coalesce(sum(private.grade_part(p, x.key -> (p->>'id'), p_answers -> x.id::text -> (p->>'id'))), 0),
           coalesce(sum((p->>'points')::numeric), 0)
      into v_score, v_max
      from public.questions x, jsonb_array_elements(x.parts) p where x.quiz_id = a.quiz_id;
    update public.attempts set answers = p_answers, score = v_score, max_score = v_max, submitted_at = now()
      where id = a.id returning * into a;
  end if;
  return jsonb_build_object('no', a.no, 'score', a.score, 'max', a.max_score,
    'seconds', round(extract(epoch from a.submitted_at - a.started_at)));
end $$;

------------------------------------------------------------------ ครู
create function public.teacher_data() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  return jsonb_build_object(
    'settings', (select data from public.settings where id = 1),
    'videos', private.teacher_videos(),
    'lives', private.teacher_lives(),
    'subjects', coalesce((select jsonb_agg(to_jsonb(s) order by s.sort, s.code) from public.subjects s), '[]'),
    'students', coalesce((select jsonb_agg(jsonb_build_object('sid', sid, 'no', no, 'grade', grade, 'room', room, 'prefix', prefix,
                   'first_name', first_name, 'last_name', last_name, 'nickname', nickname) order by grade, room, no, sid) from public.students), '[]'),
    'enrollments', coalesce((select jsonb_agg(jsonb_build_array(subject_id, sid)) from public.enrollments), '[]'),
    'items', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('quiz_ids', coalesce((select jsonb_agg(q.quiz_id) from public.item_quizzes q where q.item_id = i.id), '[]'::jsonb), 'quizzes', coalesce((select jsonb_agg(jsonb_build_object('id', q.quiz_id, 'points', q.points)) from public.item_quizzes q where q.item_id = i.id), '[]'::jsonb)) order by i.period, i.sort, i.title) from public.items i), '[]'),
    'posts', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from public.posts p), '[]'),
    'quizzes', coalesce((select jsonb_agg(to_jsonb(q) || jsonb_build_object(
                   'questions', (select count(*) from public.questions x where x.quiz_id = q.id),
                   'points', private.quiz_points(q.id),
                   'done', (select count(distinct sid) from public.attempts a where a.quiz_id = q.id and a.submitted_at is not null))
                   order by q.created_at) from public.quizzes q), '[]'));
end $$;

create function public.teacher_save_settings(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  update public.settings set data = data || p where id = 1;
end $$;

create function public.teacher_save_subject(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid());
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'code'),'') = '' or coalesce(trim(p->>'name'),'') = '' then raise exception 'กรอกรหัสวิชาและชื่อวิชา'; end if;
  insert into public.subjects (id, code, name, credit, color, sort, show_grade, show_rank)
  values (v_id, trim(p->>'code'), trim(p->>'name'), coalesce(p->>'credit',''), coalesce(nullif(p->>'color',''),'#4f93d9'),
          coalesce((p->>'sort')::int, 0), coalesce((p->>'show_grade')::boolean, false), coalesce((p->>'show_rank')::boolean, false))
  on conflict (id) do update set code = excluded.code, name = excluded.name, credit = excluded.credit, color = excluded.color,
    sort = excluded.sort, show_grade = excluded.show_grade, show_rank = excluded.show_rank;
  return v_id;
end $$;

-- เพิ่ม/แก้นักเรียนทีละหลายคน เลขบัตรว่าง = คงของเดิม
create function public.teacher_save_students(p_rows jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_sid text; v_cid text; v_old boolean; v_added int := 0; v_updated int := 0; v_errors jsonb := '[]';
begin
  perform private.require_teacher();
  if jsonb_array_length(p_rows) > 1000 then raise exception 'ครั้งละไม่เกิน 1000 คน'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_sid := trim(coalesce(r->>'sid',''));
    v_cid := upper(regexp_replace(coalesce(r->>'cid',''), '[\s-]', '', 'g'));
    v_old := exists (select 1 from public.students where sid = v_sid);
    if v_sid !~ '^[0-9]{5}$' then v_errors := v_errors || to_jsonb(v_sid || ': รหัสต้องเป็นตัวเลข 5 หลัก'); continue; end if;
    if v_cid <> '' and v_cid !~ '^[0-9A-Z]{13}$' then v_errors := v_errors || to_jsonb(v_sid || ': เลขบัตรต้องครบ 13 หลัก'); continue; end if;
    if v_cid = '' and not v_old then v_errors := v_errors || to_jsonb(v_sid || ': นักเรียนใหม่ต้องมีเลขบัตร'); continue; end if;
    if coalesce(trim(r->>'first_name'),'') = '' then v_errors := v_errors || to_jsonb(v_sid || ': ไม่มีชื่อ'); continue; end if;
    insert into public.students (sid, cid_hash, no, grade, room, prefix, first_name, last_name, nickname)
    values (v_sid, case when v_cid = '' then 'x' else extensions.crypt(v_cid, extensions.gen_salt('bf', 8)) end,
            case when r->>'no' ~ '^\d{1,3}$' then (r->>'no')::int end,
            trim(coalesce(r->>'grade','')), trim(coalesce(r->>'room','')), trim(coalesce(r->>'prefix','')),
            trim(r->>'first_name'), trim(coalesce(r->>'last_name','')), trim(coalesce(r->>'nickname','')))
    on conflict (sid) do update set
      cid_hash = case when v_cid = '' then public.students.cid_hash else excluded.cid_hash end,
      no = excluded.no, grade = excluded.grade, room = excluded.room, prefix = excluded.prefix,
      first_name = excluded.first_name, last_name = excluded.last_name, nickname = excluded.nickname,
      fails = 0, locked_until = null;
    if v_old then v_updated := v_updated + 1; else v_added := v_added + 1; end if;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'errors', v_errors);
end $$;

create function public.teacher_enroll(p_subject uuid, p_sids text[], p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  if p_on then
    insert into public.enrollments select p_subject, s.sid from public.students s where s.sid = any(p_sids) on conflict do nothing;
  else
    delete from public.enrollments where subject_id = p_subject and sid = any(p_sids);
  end if;
end $$;

create function public.teacher_save_item(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid()); v_used numeric; v_cap numeric; v_links jsonb; v_max numeric; v_n int;
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'title'),'') = '' then raise exception 'กรอกชื่อรายการ'; end if;
  -- แบบทดสอบที่ติ๊ก: quizzes = [{id, points}] (จำนวนเต็ม) หรือรุ่นเก่า quiz_ids / quiz_id แบ่งคะแนนเต็มของรายการเท่า ๆ กัน
  if jsonb_typeof(p->'quizzes') = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object('id', (x->>'id')::uuid, 'points', (x->>'points')::int)), '[]') into v_links
      from jsonb_array_elements(p->'quizzes') x;
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', t.q, 'points', 0) order by t.ord), '[]') into v_links
      from (select distinct on (q) q::uuid as q, ord from jsonb_array_elements_text(case when jsonb_typeof(p->'quiz_ids') = 'array' then p->'quiz_ids'
              when coalesce(p->>'quiz_id','') <> '' then jsonb_build_array(p->>'quiz_id') else '[]'::jsonb end) with ordinality as e(q, ord) order by q, ord) t;
    v_n := jsonb_array_length(v_links);
    if v_n > 0 then
      select jsonb_agg(jsonb_build_object('id', e->>'id', 'points',
               greatest(1, floor((p->>'max_score')::numeric / v_n)::int + case when o = 1 then ((p->>'max_score')::numeric)::int - floor((p->>'max_score')::numeric / v_n)::int * v_n else 0 end)) order by o)
        into v_links from jsonb_array_elements(v_links) with ordinality as z(e, o);
    end if;
  end if;
  v_n := jsonb_array_length(v_links);
  if v_n > 0 then
    if exists (select 1 from jsonb_array_elements(v_links) x where (x->>'points')::int < 1 or (x->>'points')::int > 100) then raise exception 'คะแนนของแบบทดสอบแต่ละชุดต้องเป็นจำนวนเต็ม 1–100'; end if;
    if (select count(distinct x->>'id') from jsonb_array_elements(v_links) x) <> v_n then raise exception 'เลือกแบบทดสอบซ้ำไม่ได้'; end if;
    if exists (select 1 from jsonb_array_elements(v_links) x where not exists
        (select 1 from public.quizzes z where z.id = (x->>'id')::uuid and z.subject_id = (p->>'subject_id')::uuid)) then
      raise exception 'เลือกแบบทดสอบของวิชาอื่นไม่ได้';
    end if;
    if nullif(p->>'video_id','') is not null then raise exception 'ผูกแบบทดสอบและวิดีโอพร้อมกันไม่ได้'; end if;
    select sum((x->>'points')::numeric) into v_max from jsonb_array_elements(v_links) x;   -- คะแนนเต็มของรายการ = ผลรวมคะแนนของแบบทดสอบที่ติ๊ก
  else
    v_max := (p->>'max_score')::numeric;
  end if;
  -- คะแนนเต็มของแต่ละช่วงคงที่ รายการรวมกันต้องไม่เกิน
  v_cap := private.period_max((p->>'period')::int);
  select coalesce(sum(max_score), 0) into v_used from public.items
   where subject_id = (p->>'subject_id')::uuid and period = (p->>'period')::int and id <> v_id;
  if v_used + v_max > v_cap then
    raise exception 'ช่วงนี้เต็ม % คะแนน ใช้ไปแล้ว % เหลือ % คะแนน', v_cap, v_used, v_cap - v_used;
  end if;
  insert into public.items (id, subject_id, period, title, max_score, due, description, video_id, visible, sort)
  values (v_id, (p->>'subject_id')::uuid, (p->>'period')::int, trim(p->>'title'), v_max,
          nullif(p->>'due','')::date, coalesce(p->>'description',''), nullif(p->>'video_id','')::uuid,
          coalesce((p->>'visible')::boolean, true), coalesce((p->>'sort')::int, 0))
  on conflict (id) do update set period = excluded.period, title = excluded.title, max_score = excluded.max_score, due = excluded.due,
    description = excluded.description, video_id = excluded.video_id, visible = excluded.visible, sort = excluded.sort;
  delete from public.item_quizzes where item_id = v_id;
  insert into public.item_quizzes (item_id, quiz_id, points) select v_id, (x->>'id')::uuid, (x->>'points')::int from jsonb_array_elements(v_links) x;
  return v_id;
end $$;

create function public.teacher_gradebook(p_subject uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  return coalesce((select jsonb_object_agg(e.sid, (
            select coalesce(jsonb_object_agg(i.id, jsonb_build_object('score', private.item_score(i.id, e.sid),
                     'manual', exists (select 1 from public.scores s where s.item_id = i.id and s.sid = e.sid))), '{}')
              from public.items i where i.subject_id = p_subject) || jsonb_build_object('_quiz', private.live_quiz(p_subject, e.sid)))
          from public.enrollments e where e.subject_id = p_subject), '{}');
end $$;

-- score = null คือลบคะแนนที่กรอก (ถ้าผูกแบบทดสอบจะกลับไปใช้คะแนนอัตโนมัติ)
create function public.teacher_set_scores(p_rows jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_item public.items; v_score numeric; v_n int := 0;
begin
  perform private.require_teacher();
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into v_item from public.items where id = (r->>'item_id')::uuid;
    if not found then raise exception 'ไม่พบรายการคะแนน'; end if;
    if r->>'score' is null or r->>'score' = '' then
      delete from public.scores where item_id = v_item.id and sid = r->>'sid';
    else
      v_score := (r->>'score')::numeric;
      if v_score < 0 or v_score > v_item.max_score then
        raise exception 'คะแนนของ % ต้องอยู่ระหว่าง 0 ถึง % (%)', r->>'sid', v_item.max_score, v_item.title;
      end if;
      insert into public.scores values (v_item.id, r->>'sid', v_score)
        on conflict (item_id, sid) do update set score = excluded.score;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function public.teacher_save_post(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid());
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'title'),'') = '' then raise exception 'กรอกหัวข้อ'; end if;
  insert into public.posts (id, kind, title, body, link, event_date, subject_id)
  values (v_id, p->>'kind', trim(p->>'title'), coalesce(p->>'body',''), coalesce(p->>'link',''),
          nullif(p->>'event_date','')::date, nullif(p->>'subject_id','')::uuid)
  on conflict (id) do update set kind = excluded.kind, title = excluded.title, body = excluded.body, link = excluded.link,
    event_date = excluded.event_date, subject_id = excluded.subject_id;
  return v_id;
end $$;

create function public.teacher_save_quiz(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid());
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'title'),'') = '' then raise exception 'กรอกชื่อแบบทดสอบ'; end if;
  insert into public.quizzes (id, subject_id, title, description, max_attempts, status)
  values (v_id, (p->>'subject_id')::uuid, trim(p->>'title'), coalesce(p->>'description',''),
          coalesce((p->>'max_attempts')::int, 2), coalesce(p->>'status','draft'))
  on conflict (id) do update set subject_id = excluded.subject_id, title = excluded.title, description = excluded.description,
    max_attempts = excluded.max_attempts, status = excluded.status;
  return v_id;
end $$;

create function public.teacher_quiz(p_quiz uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  return jsonb_build_object(
    'questions', coalesce((select jsonb_agg(to_jsonb(q) order by q.sort, q.id) from public.questions q where q.quiz_id = p_quiz), '[]'),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('sid', a.sid, 'no', a.no, 'score', a.score, 'max', a.max_score,
        'seconds', round(extract(epoch from a.submitted_at - a.started_at)), 'at', a.submitted_at) order by a.sid, a.no)
        from public.attempts a where a.quiz_id = p_quiz), '[]'));
end $$;

create function public.teacher_save_question(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid()); x jsonb; k jsonb; v_ids text[] := '{}';
begin
  perform private.require_teacher();
  if coalesce(trim(p->>'title'),'') = '' then raise exception 'กรอกชื่อคำถาม'; end if;
  if coalesce(jsonb_typeof(p->'parts'),'') <> 'array' or jsonb_array_length(p->'parts') = 0 then raise exception 'ต้องมีช่องคำตอบอย่างน้อย 1 ช่อง'; end if;
  for x in select * from jsonb_array_elements(p->'parts') loop
    k := p->'key'->(x->>'id');
    if coalesce(x->>'id','') = '' or (x->>'id') = any(v_ids) then raise exception 'รหัสช่องคำตอบซ้ำหรือว่าง'; end if;
    v_ids := v_ids || (x->>'id');
    if coalesce((x->>'points')::numeric, 0) <= 0 then raise exception 'คะแนนแต่ละช่องต้องมากกว่า 0'; end if;
    case x->>'type'
      when 'numeric' then
        if coalesce(jsonb_typeof(k->'value'),'') <> 'number' then raise exception 'ช่อง "%": ใส่คำตอบตัวเลข', x->>'label'; end if;
      when 'choice' then
        if not exists (select 1 from jsonb_array_elements_text(x->'options') o where o = k->>'value') then raise exception 'ช่อง "%": เลือกเฉลยจากตัวเลือก', x->>'label'; end if;
      when 'multi' then
        if coalesce(jsonb_array_length(k->'values'), 0) < 2 or exists (select 1 from jsonb_array_elements_text(k->'values') v
             where v not in (select jsonb_array_elements_text(x->'options'))) then raise exception 'ช่อง "%": ติ๊กเฉลยอย่างน้อย 2 ตัวเลือก', x->>'label'; end if;
        if (x->>'pick')::int is distinct from jsonb_array_length(k->'values') then raise exception 'จำนวนที่ให้เลือกไม่ตรงกับเฉลย'; end if;
      when 'text' then
        if coalesce(jsonb_array_length(k->'values'), 0) = 0 then raise exception 'ช่อง "%": ใส่คำตอบที่ยอมรับ', x->>'label'; end if;
      else raise exception 'ชนิดคำตอบไม่ถูกต้อง';
    end case;
  end loop;
  insert into public.questions (id, quiz_id, sort, title, prompt, lab, parts, key)
  values (v_id, (p->>'quiz_id')::uuid, coalesce((p->>'sort')::int, 0), trim(p->>'title'), coalesce(p->>'prompt',''),
          coalesce(p->'lab', '{"kind":"none"}'), p->'parts', p->'key')
  on conflict (id) do update set sort = excluded.sort, title = excluded.title, prompt = excluded.prompt, lab = excluded.lab,
    parts = excluded.parts, key = excluded.key;
  return v_id;
end $$;

create function public.teacher_reset_attempts(p_quiz uuid, p_sid text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  delete from public.attempts where quiz_id = p_quiz and sid = p_sid;
end $$;

create function public.teacher_delete(p_kind text, p_id text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  case p_kind
    when 'subject' then delete from public.subjects where id = p_id::uuid;
    when 'item' then delete from public.items where id = p_id::uuid;
    when 'post' then delete from public.posts where id = p_id::uuid;
    when 'quiz' then delete from public.quizzes where id = p_id::uuid;
    when 'question' then delete from public.questions where id = p_id::uuid;
    when 'student' then delete from public.students where sid = p_id;
    else raise exception 'ไม่รู้จักประเภท';
  end case;
end $$;

------------------------------------------------------------------ สิทธิ์เรียกฟังก์ชัน
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname ~ '^(public_home|student_|quiz_|teacher_)' loop
    if f.proname like 'teacher\_%' then
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    end if;
  end loop;
end $$;
