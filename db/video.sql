-- วิดีโอควิซ: บทเรียน YouTube ที่กรอข้ามไม่ได้ มีคำถามเด้งตามเวลา + คำถามนาทีทอง
-- รันต่อจาก schema.sql (ใช้ private.sid_of / require_teacher / จุดเชื่อมคะแนน)
-- กติกา: ฐานข้อมูลเป็นคนตัดสินว่าดูถึงไหน ได้กี่คะแนน เฉลยไม่เคยส่งให้นักเรียนก่อนตอบจบ

------------------------------------------------------------------ ตาราง
create table public.video_lessons (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  duration int not null check (duration between 5 and 36000),
  status text not null default 'draft' check (status in ('draft','open','closed')),
  closes_at timestamptz,                                   -- เวลาปิดรับ (ว่าง = ไม่กำหนด)
  created_at timestamptz not null default now()
);

-- accepted = เฉลย: mc = ลำดับตัวเลือก (0..), tf = true/false, short = รายการคำตอบที่ยอมรับ
create table public.video_questions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.video_lessons(id) on delete cascade,
  at_second int not null check (at_second >= 0),
  type text not null check (type in ('mc','tf','short')),
  text text not null check (length(text) between 1 and 1000),
  options jsonb,
  accepted jsonb not null,
  points int not null default 1 check (points between 1 and 100),
  explanation text not null default '',
  kind text not null default 'normal' check (kind in ('normal','golden')),
  golden_from int, golden_to int, golden_secs int,
  check (coalesce(case kind
    when 'normal' then golden_from is null and golden_to is null and golden_secs is null
    else golden_from >= 0 and golden_to > golden_from and golden_secs between 5 and 120 and at_second = golden_from
  end, false))
);

create table public.video_progress (
  lesson_id uuid not null references public.video_lessons(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  max_watched numeric not null default 0 check (max_watched >= 0),
  watch_seconds numeric not null default 0 check (watch_seconds >= 0),
  status text not null default 'watching' check (status in ('watching','done')),
  completed_at timestamptz,
  last_heartbeat timestamptz,
  primary key (lesson_id, sid)
);

create table public.video_answers (
  lesson_id uuid not null references public.video_lessons(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  question_id uuid not null references public.video_questions(id) on delete cascade,
  attempt int not null check (attempt in (1, 2)),
  answer text not null,
  correct boolean not null,
  points numeric not null default 0 check (points >= 0),
  override boolean not null default false,
  answered_at timestamptz not null default now(),
  primary key (sid, question_id, attempt)
);

-- นาทีทอง 1 แถวต่อ (นักเรียน, คำถาม): at_second คือวินาทีที่สุ่มได้ (ไม่เคยส่งให้หน้าเว็บ)
create table public.video_draws (
  lesson_id uuid not null references public.video_lessons(id) on delete cascade,
  sid text not null references public.students(sid) on delete cascade,
  question_id uuid not null references public.video_questions(id) on delete cascade,
  at_second int not null check (at_second >= 0),
  status text not null default 'pending' check (status in ('pending','open','correct','wrong','missed')),
  issued_at timestamptz,
  expires_at timestamptz,
  points numeric not null default 0 check (points >= 0),
  answer text,
  answered_at timestamptz,
  primary key (sid, question_id),
  check (status = 'pending' or (issued_at is not null and expires_at is not null))
);

alter table public.items add constraint items_video_fk foreign key (video_id) references public.video_lessons(id) on delete set null;

create index on public.video_lessons (subject_id);
create index on public.video_questions (lesson_id, at_second);
create index on public.video_progress (sid);
create index on public.video_answers (lesson_id, sid);
create index on public.video_answers (question_id);
create index on public.video_draws (lesson_id, sid);
create index on public.video_draws (question_id);
create index on public.items (video_id);

do $$
declare t text;
begin
  foreach t in array array['video_lessons','video_questions','video_progress','video_answers','video_draws'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

------------------------------------------------------------------ ฟังก์ชันภายใน
-- สถานะที่แท้จริง: เลยเวลาปิดแล้วถือว่าปิด
create function private.video_state(l public.video_lessons) returns text language sql stable set search_path = '' as $$
  select case when l.status = 'draft' then 'draft'
              when l.status = 'closed' or (l.closes_at is not null and l.closes_at <= now()) then 'closed'
              else 'open' end
$$;

-- เขียนคะแนนได้ไหม: เปิดอยู่ หรือปิดไม่เกิน 3 ชม. สำหรับคนที่เริ่มเรียนไว้แล้ว
create function private.video_writable(l public.video_lessons, p_sid text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.video_state(l) = 'open'
      or (private.video_state(l) = 'closed' and l.closes_at is not null and now() < l.closes_at + interval '3 hours'
          and exists (select 1 from public.video_progress p where p.lesson_id = l.id and p.sid = p_sid))
$$;

-- นักเรียน + บทเรียนที่เข้าได้ (ต้องลงทะเบียนวิชา และบทเรียนไม่ใช่ฉบับร่าง)
create function private.video_ctx(p_token text, p_lesson uuid, out o_sid text, out o_lesson public.video_lessons)
language plpgsql stable security definer set search_path = '' as $$
begin
  o_sid := private.sid_of(p_token);
  select l.* into o_lesson from public.video_lessons l
    join public.enrollments e on e.subject_id = l.subject_id and e.sid = o_sid
   where l.id = p_lesson and l.status <> 'draft';
  if not found then raise exception 'ไม่พบบทเรียนนี้'; end if;
end $$;

-- ล็อกแถวความคืบหน้าของคนนี้ (กันคำสั่งซ้อนกัน)
create function private.video_lock(p_lesson uuid, p_sid text) returns public.video_progress
language plpgsql security definer set search_path = '' as $$
declare v public.video_progress;
begin
  insert into public.video_progress (lesson_id, sid) values (p_lesson, p_sid) on conflict (lesson_id, sid) do nothing;
  select * into v from public.video_progress p where p.lesson_id = p_lesson and p.sid = p_sid for update;
  return v;
end $$;

create function private.video_norm(p text) returns text language sql immutable set search_path = '' as $$
  select btrim(lower(regexp_replace(
           regexp_replace(translate(coalesce(p, ''), '๐๑๒๓๔๕๖๗๘๙', '0123456789'),
                          '[' || chr(8203) || '-' || chr(8205) || chr(65279) || ']', '', 'g'),
           '\s+', ' ', 'g')))
$$;

-- ตรวจคำตอบ; รูปแบบผิดหรือว่าง = null (ไม่เสียสิทธิ์ตอบ)
create function private.video_check(q public.video_questions, p_answer text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare v_a text := btrim(coalesce(p_answer, '')); v_norm text;
begin
  if p_answer is null or length(p_answer) > 500 then return null; end if;
  if q.type = 'mc' then
    if v_a !~ '^[0-9]{1,2}$' then return null; end if;
    if v_a::int >= jsonb_array_length(q.options) then return null; end if;
    return v_a::int = (q.accepted::text)::int;
  elsif q.type = 'tf' then
    if v_a not in ('true', 'false') then return null; end if;
    return v_a::boolean = (q.accepted::text)::boolean;
  end if;
  v_norm := private.video_norm(p_answer);
  if v_norm = '' then return null; end if;
  return exists (select 1 from jsonb_array_elements_text(q.accepted) e(v) where private.video_norm(e.v) = v_norm);
end $$;

create function private.video_reveal(q public.video_questions) returns text language sql immutable set search_path = '' as $$
  select case q.type
    when 'mc' then q.options ->> ((q.accepted::text)::int)
    when 'tf' then case when (q.accepted::text)::boolean then 'ถูก' else 'ผิด' end
    else q.accepted ->> 0 end
$$;

create function private.video_max(p_lesson uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(points), 0)::numeric from public.video_questions where lesson_id = p_lesson
$$;

-- คะแนนที่ได้: ข้อปกติใช้ครั้งที่ดีที่สุด + นาทีทอง
create function private.video_earned(p_lesson uuid, p_sid text) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(b.best) from (
            select max(a.points) as best from public.video_answers a
              join public.video_questions q on q.id = a.question_id and q.kind = 'normal'
             where a.lesson_id = p_lesson and a.sid = p_sid group by a.question_id) b), 0)
       + coalesce((select sum(d.points) from public.video_draws d where d.lesson_id = p_lesson and d.sid = p_sid), 0)
$$;

-- ครบเมื่อ: ดูถึงอีก 3 วินาทีจบ + ข้อปกติจบทุกข้อ (ถูก หรือครบ 2 ครั้ง) + นาทีทองมีผลทุกข้อ (ไม่มีวันย้อนกลับ)
create function private.video_refresh(p_lesson uuid, p_sid text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  update public.video_progress p set status = 'done', completed_at = coalesce(p.completed_at, now())
   where p.lesson_id = p_lesson and p.sid = p_sid and p.status <> 'done'
     and p.max_watched >= (select l.duration - 3 from public.video_lessons l where l.id = p_lesson)
     and not exists (select 1 from public.video_questions q where q.lesson_id = p_lesson and q.kind = 'normal'
           and not exists (select 1 from public.video_answers a where a.sid = p_sid and a.question_id = q.id
                            having bool_or(a.correct) or count(*) >= 2))
     and not exists (select 1 from public.video_questions q where q.lesson_id = p_lesson and q.kind = 'golden'
           and not exists (select 1 from public.video_draws d where d.sid = p_sid and d.question_id = q.id
                            and d.status in ('correct','wrong','missed')));
  select p.status into v_status from public.video_progress p where p.lesson_id = p_lesson and p.sid = p_sid;
  return v_status;
end $$;

-- สุ่มวินาทีให้นาทีทองที่ยังไม่มี (รวมข้อที่ครูเพิ่มทีหลัง)
create function private.video_draw_ensure(p_lesson uuid, p_sid text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.video_draws d using public.video_questions q
   where d.lesson_id = p_lesson and d.sid = p_sid and d.status = 'pending'
     and q.id = d.question_id and (d.at_second < q.golden_from or d.at_second > q.golden_to);
  insert into public.video_draws (lesson_id, sid, question_id, at_second)
    select p_lesson, p_sid, q.id,
           q.golden_from + ((get_byte(b.x, 0)::bigint * 16777216 + get_byte(b.x, 1) * 65536
                             + get_byte(b.x, 2) * 256 + get_byte(b.x, 3)) % (q.golden_to - q.golden_from + 1))::int
      from public.video_questions q
      cross join lateral (select extensions.gen_random_bytes(4) as x, q.id as qid) b
     where q.lesson_id = p_lesson and q.kind = 'golden'
    on conflict do nothing;
end $$;

-- ข้อที่เปิดแล้วเลยเวลา + 3 วินาที = ไม่ทัน (0 คะแนน)
create function private.video_sweep(p_lesson uuid, p_sid text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.video_draws d set status = 'missed', points = 0
   where d.lesson_id = p_lesson and d.sid = p_sid and d.status = 'open' and now() > d.expires_at + interval '3 seconds';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ข้อนาทีทองที่กำลังเปิด (ไม่มีเฉลย ไม่มีช่วงเวลา ไม่มีวินาทีที่สุ่ม) p_issue = เปิดข้อถัดไปได้
create function private.video_golden_payload(p_lesson uuid, p_sid text, p_max numeric, p_issue boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.video_draws; q public.video_questions;
begin
  select * into d from public.video_draws x where x.lesson_id = p_lesson and x.sid = p_sid and x.status = 'open'
   order by x.issued_at, x.question_id limit 1;
  if found then
    if now() >= d.expires_at then return null; end if;
  else
    if not p_issue then return null; end if;
    select * into d from public.video_draws x
     where x.lesson_id = p_lesson and x.sid = p_sid and x.status = 'pending' and x.at_second <= p_max
     order by x.at_second, x.question_id limit 1 for update;
    if not found then return null; end if;
    select * into q from public.video_questions v where v.id = d.question_id;
    update public.video_draws x set status = 'open', issued_at = now(), expires_at = now() + make_interval(secs => q.golden_secs)
     where x.sid = d.sid and x.question_id = d.question_id returning * into d;
  end if;
  select * into q from public.video_questions v where v.id = d.question_id;
  return jsonb_build_object('id', q.id, 'type', q.type, 'text', q.text,
    'options', case when q.type = 'mc' then q.options end,
    'secs_left', round(greatest(0, extract(epoch from (d.expires_at - now())))::numeric, 1));
end $$;

-- คะแนนนาทีทองรวม แสดงเมื่อเรียนครบแล้วเท่านั้น
create function private.video_golden_result(p_lesson uuid, p_sid text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when count(*) > 0 then jsonb_build_object(
           'got', coalesce(sum(d.points) filter (where d.status in ('correct','wrong','missed')), 0),
           'total', coalesce(sum(q.points), 0)) end
    from public.video_questions q
    left join public.video_draws d on d.question_id = q.id and d.sid = p_sid
   where q.lesson_id = p_lesson and q.kind = 'golden'
$$;

------------------------------------------------------------------ จุดเชื่อมกับ HUB
create or replace function private.video_ratio(p_video uuid, p_sid text) returns numeric language sql stable security definer set search_path = '' as $$
  select least(1, private.video_earned(p_video, p_sid) / m.total)
    from (select private.video_max(p_video) as total) m
   where m.total > 0 and exists (select 1 from public.video_progress p where p.lesson_id = p_video and p.sid = p_sid
     and (p.max_watched > 0 or exists (select 1 from public.video_answers a where a.lesson_id = p_video and a.sid = p_sid)))
$$;

create or replace function private.video_cards(p_sid text, p_subject uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'title', l.title, 'duration', l.duration, 'closes_at', l.closes_at,
           'status', private.video_state(l), 'writable', private.video_writable(l, p_sid),
           'questions', (select count(*) from public.video_questions q where q.lesson_id = l.id and q.kind = 'normal'),
           'points', private.video_max(l.id),
           'started', p.sid is not null,
           'percent', case when p.sid is null then 0 else least(100, round(100 * p.max_watched / l.duration)) end,
           'score', case when p.sid is null then null else private.video_earned(l.id, p_sid) end,
           'done', coalesce(p.status = 'done', false)) order by l.created_at), '[]'::jsonb)
    from public.video_lessons l
    left join public.video_progress p on p.lesson_id = l.id and p.sid = p_sid
   where l.subject_id = p_subject and (private.video_state(l) = 'open' or (private.video_state(l) = 'closed' and p.sid is not null))
$$;

create or replace function private.teacher_videos() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object(
           'state', private.video_state(l),
           'questions', (select count(*) from public.video_questions q where q.lesson_id = l.id),
           'points', private.video_max(l.id),
           'started', (select count(*) from public.video_progress p where p.lesson_id = l.id),
           'done', (select count(*) from public.video_progress p where p.lesson_id = l.id and p.status = 'done'))
           order by l.created_at), '[]'::jsonb)
    from public.video_lessons l
$$;

------------------------------------------------------------------ นักเรียน
create function public.video_load(p_token text, p_lesson uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; l public.video_lessons; v_write boolean; v_prog public.video_progress; v_status text; v_gold jsonb; v_out jsonb;
begin
  select * into c from private.video_ctx(p_token, p_lesson);
  l := c.o_lesson;
  v_write := private.video_writable(l, c.o_sid);
  if v_write then
    v_prog := private.video_lock(l.id, c.o_sid);
    -- เริ่มนับเวลาจากตอนเปิดบทเรียน เวลาก่อนหน้าไม่นับ
    update public.video_progress p set last_heartbeat = now() where p.lesson_id = l.id and p.sid = c.o_sid;
    v_status := v_prog.status;
    if private.video_sweep(l.id, c.o_sid) > 0 then v_status := private.video_refresh(l.id, c.o_sid); end if;
    perform private.video_draw_ensure(l.id, c.o_sid);
    v_gold := private.video_golden_payload(l.id, c.o_sid, v_prog.max_watched, true);
  else
    select * into v_prog from public.video_progress p where p.lesson_id = l.id and p.sid = c.o_sid;
    if not found then raise exception 'บทเรียนนี้ปิดแล้ว'; end if;
    v_status := v_prog.status;
  end if;

  v_out := jsonb_build_object(
    'lesson', jsonb_build_object('id', l.id, 'title', l.title, 'youtube_id', l.youtube_id, 'duration', l.duration, 'closes_at', l.closes_at),
    'writable', v_write,
    'points', private.video_max(l.id),
    'score', private.video_earned(l.id, c.o_sid),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'at_second', q.at_second, 'type', q.type, 'text', q.text,
                   'options', case when q.type = 'mc' then q.options end, 'points', q.points) order by q.at_second, q.id)
                   from public.video_questions q where q.lesson_id = l.id and q.kind = 'normal'), '[]'::jsonb),
    'progress', jsonb_build_object('max_watched', v_prog.max_watched, 'status', v_status),
    'answered', coalesce((select jsonb_agg(jsonb_build_object('question_id', q.id, 'correct', a.correct, 'attempt', a.attempt,
                   'points', a.points, 'reveal', case when a.correct or a.attempt >= 2 then private.video_reveal(q) end,
                   'explanation', case when a.correct or a.attempt >= 2 then nullif(q.explanation, '') end) order by q.at_second, q.id)
                   from public.video_questions q
                   cross join lateral (select bool_or(x.correct) as correct, max(x.attempt) as attempt, max(x.points) as points
                                         from public.video_answers x where x.sid = c.o_sid and x.question_id = q.id) a
                  where q.lesson_id = l.id and q.kind = 'normal' and a.attempt is not null), '[]'::jsonb));
  if v_gold is not null then v_out := v_out || jsonb_build_object('golden', v_gold); end if;
  if v_status = 'done' then v_out := v_out || jsonb_build_object('golden_result', private.video_golden_result(l.id, c.o_sid)); end if;
  return v_out;
end $$;

-- หน้าเว็บส่งทุก 10 วินาที: เวลาที่ดูได้เดินไม่เกินเวลาจริง x1.25 (กันกรอ / เร่งความเร็ว)
create function public.video_beat(p_token text, p_lesson uuid, p_pos numeric, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l public.video_lessons; v_prog public.video_progress; v_pos numeric; v_el numeric := 0; v_new numeric;
        v_play boolean; v_status text; v_gold jsonb; v_out jsonb;
begin
  select * into c from private.video_ctx(p_token, p_lesson);
  l := c.o_lesson;
  if p_state is null or p_state not in ('playing','paused','ad','ended') then raise exception 'bad'; end if;
  if p_pos is null or p_pos = 'NaN'::numeric then raise exception 'bad'; end if;
  if not private.video_writable(l, c.o_sid) then raise exception 'closed'; end if;
  v_play := p_state in ('playing','ended');
  v_pos := greatest(0, least(p_pos, l.duration));

  v_prog := private.video_lock(l.id, c.o_sid);
  if v_prog.last_heartbeat is not null then
    v_el := least(120, greatest(0, extract(epoch from (now() - v_prog.last_heartbeat))));
  end if;
  v_new := v_prog.max_watched;
  if v_play then
    v_new := greatest(v_prog.max_watched,
                      least(v_pos, v_prog.max_watched + v_el * 1.25 + case when v_el >= 8 then 2 else 0 end));
  end if;
  update public.video_progress p
     set max_watched = v_new, watch_seconds = p.watch_seconds + case when v_play then v_el else 0 end, last_heartbeat = now()
   where p.lesson_id = l.id and p.sid = c.o_sid;

  perform private.video_sweep(l.id, c.o_sid);
  perform private.video_draw_ensure(l.id, c.o_sid);
  v_gold := private.video_golden_payload(l.id, c.o_sid, v_new, p_state <> 'ad');
  v_status := private.video_refresh(l.id, c.o_sid);
  v_out := jsonb_build_object('max_watched', v_new, 'status', v_status);
  if v_gold is not null then v_out := v_out || jsonb_build_object('golden', v_gold); end if;
  if v_status = 'done' then v_out := v_out || jsonb_build_object('golden_result', private.video_golden_result(l.id, c.o_sid)); end if;
  return v_out;
end $$;

-- ข้อปกติ: 2 ครั้ง ถูกครั้งแรกได้เต็ม ครั้งที่สองได้ครึ่ง
create function public.video_answer(p_token text, p_lesson uuid, p_question uuid, p_answer text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l public.video_lessons; q public.video_questions; v_prog public.video_progress;
        v_n int; v_done boolean; v_correct boolean; v_points numeric; v_fin boolean; v_status text;
begin
  select * into c from private.video_ctx(p_token, p_lesson);
  l := c.o_lesson;
  select * into q from public.video_questions x where x.id = p_question and x.lesson_id = l.id and x.kind = 'normal';
  if not found then raise exception 'bad'; end if;
  if not private.video_writable(l, c.o_sid) then raise exception 'closed'; end if;
  v_prog := private.video_lock(l.id, c.o_sid);
  if q.at_second > v_prog.max_watched + 2 then raise exception 'bad'; end if;   -- ยังดูไม่ถึง
  select count(*), coalesce(bool_or(a.correct), false) into v_n, v_done
    from public.video_answers a where a.sid = c.o_sid and a.question_id = q.id;
  if v_done or v_n >= 2 then raise exception 'bad'; end if;
  v_correct := private.video_check(q, p_answer);
  if v_correct is null then raise exception 'bad'; end if;
  v_points := case when not v_correct then 0 when v_n = 0 then q.points else round(q.points / 2.0, 2) end;
  insert into public.video_answers (lesson_id, sid, question_id, attempt, answer, correct, points)
    values (l.id, c.o_sid, q.id, v_n + 1, p_answer, v_correct, v_points);
  v_status := private.video_refresh(l.id, c.o_sid);
  v_fin := v_correct or v_n + 1 >= 2;
  return jsonb_build_object('correct', v_correct, 'attempt', v_n + 1, 'points', v_points, 'finished', v_fin,
    'reveal', case when v_fin then private.video_reveal(q) end,
    'explanation', case when v_fin then nullif(q.explanation, '') end, 'status', v_status);
end $$;

-- นาทีทอง: ตอบได้ครั้งเดียวก่อนหมดเวลา (เผื่อเน็ต 3 วินาที) ไม่เฉลย
create function public.video_golden_answer(p_token text, p_lesson uuid, p_question uuid, p_answer text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l public.video_lessons; q public.video_questions; d public.video_draws; v_correct boolean; v_points numeric;
begin
  select * into c from private.video_ctx(p_token, p_lesson);
  l := c.o_lesson;
  select * into q from public.video_questions x where x.id = p_question and x.lesson_id = l.id and x.kind = 'golden';
  if not found then raise exception 'bad'; end if;
  if not private.video_writable(l, c.o_sid) then raise exception 'closed'; end if;
  perform private.video_lock(l.id, c.o_sid);
  select * into d from public.video_draws x where x.sid = c.o_sid and x.question_id = q.id for update;
  if not found or d.status <> 'open' or now() > d.expires_at + interval '3 seconds' then raise exception 'bad'; end if;
  v_correct := private.video_check(q, p_answer);
  if v_correct is null then raise exception 'bad'; end if;
  v_points := case when v_correct then q.points else 0 end;
  update public.video_draws x set status = case when v_correct then 'correct' else 'wrong' end,
         points = v_points, answer = p_answer, answered_at = now()
   where x.sid = d.sid and x.question_id = d.question_id;
  perform private.video_refresh(l.id, c.o_sid);
  return jsonb_build_object('correct', v_correct, 'points', v_points);
end $$;

------------------------------------------------------------------ ครู
create function public.teacher_video_save_lesson(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid()); v_dur int; v_title text := btrim(coalesce(p->>'title',''));
begin
  perform private.require_teacher();
  if v_title = '' or length(v_title) > 200 then raise exception 'กรอกชื่อบทเรียน'; end if;
  if coalesce(p->>'youtube_id','') !~ '^[A-Za-z0-9_-]{6,20}$' then raise exception 'ลิงก์วิดีโอไม่ถูกต้อง'; end if;
  v_dur := (p->>'duration')::int;
  if v_dur is null or v_dur < 5 or v_dur > 36000 then raise exception 'ความยาวคลิปไม่ถูกต้อง'; end if;
  if exists (select 1 from public.video_questions q where q.lesson_id = v_id
              and ((q.kind = 'normal' and q.at_second > v_dur - 1) or (q.kind = 'golden' and q.golden_to > v_dur - 5))) then
    raise exception 'มีคำถามอยู่หลังจุดจบของคลิป แก้เวลาคำถามก่อน';
  end if;
  insert into public.video_lessons (id, subject_id, title, youtube_id, duration, closes_at)
  values (v_id, (p->>'subject_id')::uuid, v_title, p->>'youtube_id', v_dur, nullif(p->>'closes_at','')::timestamptz)
  on conflict (id) do update set subject_id = excluded.subject_id, title = excluded.title, youtube_id = excluded.youtube_id,
    duration = excluded.duration, closes_at = excluded.closes_at;
  return v_id;
end $$;

-- เปิด / ปิด / กลับเป็นฉบับร่าง (ปิด = จับเวลาปิดตอนนี้ คนที่เริ่มแล้วส่งต่อได้ 3 ชม.)
create function public.teacher_video_status(p_lesson uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  if p_status not in ('draft','open','closed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  update public.video_lessons l set status = p_status,
    closes_at = case when p_status = 'closed' then least(coalesce(l.closes_at, now()), now())
                     when l.closes_at <= now() then null else l.closes_at end
   where l.id = p_lesson;
  if not found then raise exception 'ไม่พบบทเรียน'; end if;
end $$;

create function public.teacher_video_save_question(p jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := coalesce(nullif(p->>'id','')::uuid, gen_random_uuid()); l public.video_lessons; old public.video_questions;
        v_kind text := coalesce(nullif(p->>'kind',''), 'normal'); v_type text := p->>'type'; v_text text := btrim(coalesce(p->>'text',''));
        v_opts jsonb; v_acc jsonb := p->'accepted'; v_points int; v_at int; v_from int; v_to int; v_secs int;
begin
  perform private.require_teacher();
  select * into l from public.video_lessons where id = (p->>'lesson_id')::uuid;
  if not found then raise exception 'ไม่พบบทเรียน'; end if;
  select * into old from public.video_questions where id = v_id;
  if old.id is not null and (old.lesson_id <> l.id or old.kind <> v_kind) then raise exception 'เปลี่ยนชนิดคำถามไม่ได้ ให้ลบแล้วสร้างใหม่'; end if;
  if v_kind not in ('normal','golden') or v_type is null or v_type not in ('mc','tf','short') then raise exception 'ชนิดคำถามไม่ถูกต้อง'; end if;
  if v_text = '' or length(v_text) > 1000 then raise exception 'พิมพ์คำถาม'; end if;
  v_points := coalesce((p->>'points')::int, 1);
  if v_points < 1 or v_points > 100 then raise exception 'คะแนน 1 ถึง 100'; end if;

  if v_type = 'mc' then
    select coalesce(jsonb_agg(btrim(x)), '[]') into v_opts from jsonb_array_elements_text(coalesce(p->'options','[]')) x where btrim(x) <> '';
    if jsonb_array_length(v_opts) < 2 or jsonb_array_length(v_opts) > 6 then raise exception 'ใส่ตัวเลือก 2 ถึง 6 ข้อ'; end if;
    if coalesce(jsonb_typeof(v_acc),'') <> 'number' or (v_acc::text)::numeric not in (select generate_series(0, jsonb_array_length(v_opts) - 1)) then
      raise exception 'เลือกข้อที่ถูก';
    end if;
  elsif v_type = 'tf' then
    if coalesce(jsonb_typeof(v_acc),'') <> 'boolean' then raise exception 'เลือกว่าถูกหรือผิด'; end if;
  else
    if coalesce(jsonb_typeof(v_acc),'') <> 'array' or not exists (select 1 from jsonb_array_elements_text(v_acc) x where private.video_norm(x) <> '') then
      raise exception 'ใส่คำตอบที่ยอมรับอย่างน้อย 1 คำ';
    end if;
    select jsonb_agg(btrim(x)) into v_acc from jsonb_array_elements_text(v_acc) x where private.video_norm(x) <> '';
  end if;

  if v_kind = 'golden' then
    v_from := (p->>'golden_from')::int; v_to := (p->>'golden_to')::int; v_secs := (p->>'golden_secs')::int;
    if v_from is null or v_to is null or v_from < 0 or v_to <= v_from then raise exception 'ช่วงเวลานาทีทองไม่ถูกต้อง'; end if;
    if v_to > l.duration - 5 then raise exception 'ช่วงนาทีทองต้องจบก่อนคลิปจบอย่างน้อย 5 วินาที'; end if;
    if v_secs is null or v_secs < 5 or v_secs > 120 then raise exception 'เวลาตอบ 5 ถึง 120 วินาที'; end if;
    v_at := v_from;
  else
    v_at := (p->>'at_second')::int;
    if v_at is null or v_at < 0 or v_at > l.duration - 1 then raise exception 'เวลาคำถามต้องอยู่ในคลิป'; end if;
  end if;

  insert into public.video_questions (id, lesson_id, at_second, type, text, options, accepted, points, explanation, kind, golden_from, golden_to, golden_secs)
  values (v_id, l.id, v_at, v_type, v_text, v_opts, v_acc, v_points, btrim(coalesce(p->>'explanation','')), v_kind, v_from, v_to, v_secs)
  on conflict (id) do update set at_second = excluded.at_second, type = excluded.type, text = excluded.text, options = excluded.options,
    accepted = excluded.accepted, points = excluded.points, explanation = excluded.explanation,
    golden_from = excluded.golden_from, golden_to = excluded.golden_to, golden_secs = excluded.golden_secs;
  if v_kind = 'golden' then   -- ช่วงเวลาเปลี่ยน: ที่สุ่มไว้แต่ยังไม่เด้งให้สุ่มใหม่
    delete from public.video_draws d where d.question_id = v_id and d.status = 'pending' and (d.at_second < v_from or d.at_second > v_to);
  end if;
  return v_id;
end $$;

-- บทเรียน + คำถามพร้อมเฉลย + ผลรายคน (ครูเท่านั้น)
create function public.teacher_video_lesson(p_lesson uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.video_lessons; v_sid text; v_max numeric;
begin
  perform private.require_teacher();
  select * into l from public.video_lessons where id = p_lesson;
  if not found then raise exception 'ไม่พบบทเรียน'; end if;
  for v_sid in select distinct d.sid from public.video_draws d
                where d.lesson_id = l.id and d.status = 'open' and now() > d.expires_at + interval '3 seconds' order by 1 loop
    perform private.video_lock(l.id, v_sid);
    perform private.video_sweep(l.id, v_sid);
    perform private.video_refresh(l.id, v_sid);
  end loop;
  v_max := private.video_max(l.id);
  return jsonb_build_object(
    'lesson', to_jsonb(l) || jsonb_build_object('state', private.video_state(l)),
    'points', v_max,
    'questions', coalesce((select jsonb_agg(to_jsonb(q) || jsonb_build_object(
                   'wrong_percent', (select round(100.0 * count(*) filter (where not a.correct) / nullif(count(*), 0))
                                       from public.video_answers a where a.question_id = q.id and a.attempt = 1))
                   order by q.kind desc, q.at_second, q.id) from public.video_questions q where q.lesson_id = l.id), '[]'::jsonb),
    'students', coalesce((select jsonb_agg(jsonb_build_object(
                   'sid', s.sid, 'no', s.no, 'grade', s.grade, 'room', s.room, 'prefix', s.prefix,
                   'first_name', s.first_name, 'last_name', s.last_name,
                   'started', p.sid is not null,
                   'watched', case when p.sid is null then 0 else least(100, round(100 * p.max_watched / l.duration)) end,
                   'done', coalesce(p.status = 'done', false), 'completed_at', p.completed_at,
                   'earned', case when p.sid is null then null else private.video_earned(l.id, s.sid) end,
                   'golden_right', (select count(*) from public.video_draws d where d.lesson_id = l.id and d.sid = s.sid and d.status = 'correct'),
                   'golden_wrong', (select count(*) from public.video_draws d where d.lesson_id = l.id and d.sid = s.sid and d.status = 'wrong'),
                   'golden_missed', (select count(*) from public.video_draws d where d.lesson_id = l.id and d.sid = s.sid and d.status = 'missed'),
                   'short', coalesce((select jsonb_agg(jsonb_build_object('q', a.question_id, 'attempt', a.attempt, 'answer', a.answer,
                                       'correct', a.correct, 'override', a.override) order by a.question_id, a.attempt)
                                       from public.video_answers a join public.video_questions q on q.id = a.question_id and q.type = 'short'
                                      where a.lesson_id = l.id and a.sid = s.sid), '[]'::jsonb))
                   order by s.grade, s.room, s.no, s.sid)
                   from public.enrollments e join public.students s on s.sid = e.sid
                   left join public.video_progress p on p.lesson_id = l.id and p.sid = s.sid
                  where e.subject_id = l.subject_id), '[]'::jsonb));
end $$;

-- ครูแก้ผลข้อตอบสั้น (ครั้งล่าสุด): ถูก = ได้คะแนนเต็มของข้อ
create function public.teacher_video_override(p_sid text, p_question uuid, p_correct boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.video_questions; v_attempt int;
begin
  perform private.require_teacher();
  select * into q from public.video_questions where id = p_question;
  if not found or q.type <> 'short' or q.kind <> 'normal' or p_correct is null then raise exception 'แก้ได้เฉพาะคำถามตอบสั้น'; end if;
  perform 1 from public.video_progress p where p.lesson_id = q.lesson_id and p.sid = p_sid for update;
  select max(a.attempt) into v_attempt from public.video_answers a where a.sid = p_sid and a.question_id = q.id;
  if v_attempt is null then raise exception 'นักเรียนยังไม่ได้ตอบข้อนี้'; end if;
  update public.video_answers a set correct = p_correct, override = true, points = case when p_correct then q.points else 0 end
   where a.sid = p_sid and a.question_id = q.id and a.attempt = v_attempt;
  perform private.video_refresh(q.lesson_id, p_sid);
end $$;

-- ให้นักเรียนคนนี้เริ่มบทเรียนใหม่
create function public.teacher_video_reset(p_lesson uuid, p_sid text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  delete from public.video_answers where lesson_id = p_lesson and sid = p_sid;
  delete from public.video_draws where lesson_id = p_lesson and sid = p_sid;
  delete from public.video_progress where lesson_id = p_lesson and sid = p_sid;
end $$;

create function public.teacher_video_delete(p_kind text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_teacher();
  if p_kind = 'lesson' then delete from public.video_lessons where id = p_id;
  elsif p_kind = 'question' then delete from public.video_questions where id = p_id;
  else raise exception 'ไม่รู้จักประเภท';
  end if;
end $$;

------------------------------------------------------------------ สิทธิ์เรียกฟังก์ชัน
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'private' and p.proname like 'video\_%')
               or (n.nspname = 'public' and (p.proname like 'video\_%' or p.proname like 'teacher\_video\_%')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then
      execute format('grant execute on function %s to %s', f.sig,
        case when f.proname like 'teacher\_%' then 'authenticated' else 'anon, authenticated' end);
    end if;
  end loop;
end $$;
revoke execute on function private.teacher_videos() from public, anon, authenticated;
