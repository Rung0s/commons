-- COMMONS real configuration: the six bookable spots. Idempotent. Apply AFTER migrations.
-- Capacities, hours and house rules below are ASSUMPTIONS to be confirmed by the dorm (editable in /admin/resources).
insert into spaces (id, name, description) values ('10000000-0000-4000-8000-0000000000c1', 'Commons', 'Shared spots of the dormitory')
  on conflict (id) do nothing;
insert into fairness_groups (id, name) values
 ('20000000-0000-4000-8000-0000000000c1', 'Blue'), ('20000000-0000-4000-8000-0000000000c2', 'TV'),
 ('20000000-0000-4000-8000-0000000000c3', 'Cinema'), ('20000000-0000-4000-8000-0000000000c4', 'Piano'),
 ('20000000-0000-4000-8000-0000000000c5', 'Table Tennis'), ('20000000-0000-4000-8000-0000000000c6', 'Table Football')
  on conflict (name) do nothing;

-- hide everything that is not one of the six spots
update resources set status = 'hidden' where slug not in ('blue', 'tv', 'cinema', 'piano', 'table-tennis', 'table-football');

insert into resources (space_id, fairness_group_id, name, slug, category, kind, capacity, min_people, bookable, status, open_min, close_min, equipment, rules, sort_order)
select '10000000-0000-4000-8000-0000000000c1', g.id, v.name, v.slug, v.category, v.kind, v.capacity, v.min_people, true, 'active', v.open_min, 1440, v.equipment, v.rules, v.sort
from (values
  ('Blue',           'blue',           'other',         'room',      12, 4, 480, '{}'::text[],           'Four or more people. Leave the room tidy and the door closed.', 1),
  ('TV',             'tv',             'entertainment', 'equipment', 10, 2, 480, '{"Large display"}',    'Two or more people. Keep the volume reasonable after 22:00.', 2),
  ('Cinema',         'cinema',         'entertainment', 'room',      14, 2, 600, '{"Projector","Sound system"}', 'Two or more people, for watching. Not a place to just talk. Close the door at the end.', 3),
  ('Piano',          'piano',          'music',         'equipment',  2, 1, 600, '{"Upright piano"}',     'Lid closed after use. No drinks on the instrument. Quiet hours apply.', 4),
  ('Table Tennis',   'table-tennis',   'other',         'equipment',  4, 2, 480, '{"Table","Paddles"}',   'Two or more players. Put paddles and balls back.', 5),
  ('Table Football', 'table-football', 'other',         'equipment',  4, 2, 480, '{"Table"}',             'Two or more players.', 6)
) as v(name, slug, category, kind, capacity, min_people, open_min, equipment, rules, sort)
join fairness_groups g on g.name = v.name
on conflict (slug) do update set name = excluded.name, category = excluded.category, kind = excluded.kind, capacity = excluded.capacity,
  min_people = excluded.min_people, bookable = true, status = 'active', parent_id = null, open_min = excluded.open_min,
  close_min = excluded.close_min, equipment = excluded.equipment, rules = excluded.rules, sort_order = excluded.sort_order,
  space_id = excluded.space_id, fairness_group_id = excluded.fairness_group_id;
