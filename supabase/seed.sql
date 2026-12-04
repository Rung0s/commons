-- SYNTHETIC SEED DATA. Illustrative only: no real rooms, capacities, residents or domains.
-- Dormitory management must supply the real configuration before production.
insert into allowed_email_domains values ('dorm.example');

insert into profiles (id, email, display_name, resident_code) values
 ('00000000-0000-4000-8000-000000000001', 'alice@dorm.example',  'Alice (demo)',  'ALICE001'),
 ('00000000-0000-4000-8000-000000000002', 'bruno@dorm.example',  'Bruno (demo)',  'BRUNO002'),
 ('00000000-0000-4000-8000-000000000003', 'chiara@dorm.example', 'Chiara (demo)', 'CHIARA03'),
 ('00000000-0000-4000-8000-000000000004', 'dario@dorm.example',  'Dario (demo)',  'DARIO004'),
 ('00000000-0000-4000-8000-000000000005', 'elena@dorm.example',  'Elena (demo)',  'ELENA005'),
 ('00000000-0000-4000-8000-0000000000a1', 'mod@dorm.example',    'Moderator (demo)', 'MOD00001'),
 ('00000000-0000-4000-8000-0000000000a2', 'admin@dorm.example',  'Admin (demo)',  'ADMIN001'),
 ('00000000-0000-4000-8000-0000000000f1', 'guest@other.example', 'Valid-domain? No (demo)', 'GUEST001');
insert into resident_memberships (email, room_label) values
 ('alice@dorm.example', 'A-101'), ('bruno@dorm.example', 'A-102'), ('chiara@dorm.example', 'B-201'),
 ('dario@dorm.example', 'B-202'), ('elena@dorm.example', 'C-301'),
 ('mod@dorm.example', 'staff'), ('admin@dorm.example', 'staff');
insert into role_assignments (profile_id, role) values
 ('00000000-0000-4000-8000-0000000000a1', 'moderator'),
 ('00000000-0000-4000-8000-0000000000a2', 'admin');

insert into spaces (id, name, description) values
 ('10000000-0000-4000-8000-000000000001', 'Ground floor commons', 'Illustrative layout'),
 ('10000000-0000-4000-8000-000000000002', 'Study wing', 'Illustrative layout');

insert into fairness_groups (id, name) values
 ('20000000-0000-4000-8000-000000000001', 'Hall TV'),
 ('20000000-0000-4000-8000-000000000002', 'TV Room'),
 ('20000000-0000-4000-8000-000000000003', 'Piano'),
 ('20000000-0000-4000-8000-000000000004', 'Study Room 1'),
 ('20000000-0000-4000-8000-000000000005', 'Study Room 2'),
 ('20000000-0000-4000-8000-000000000006', 'Open study area');

-- id, space, parent, group, name, slug, category, kind, capacity, bookable, equipment, rules, seat_label
insert into resources (id, space_id, parent_id, fairness_group_id, name, slug, category, kind, capacity, bookable, equipment, rules, seat_label, sort_order) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',null,'20000000-0000-4000-8000-000000000001','Hall TV','hall-tv','entertainment','equipment',12,true,'{"Large display","HDMI input","Sofas"}','Shared hall: the TV is reserved, the hall stays open. Keep volume reasonable after 22:00. Follow dorm content rules.',null,1),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',null,'20000000-0000-4000-8000-000000000002','TV Room','tv-room','entertainment','room',10,true,'{"Projector","Sound system","Sofas"}','Close the door at the end. No food that stains the sofas. Follow dorm content rules.',null,2),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',null,'20000000-0000-4000-8000-000000000003','Piano','piano','music','equipment',2,true,'{"Upright piano","Headphone output"}','Lid closed after use. No drinks on the instrument. Quiet hours apply.',null,3),
 ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002',null,'20000000-0000-4000-8000-000000000004','Study Room 1','study-room-1','study','room',6,true,'{"Whiteboard","Power sockets","Large table"}','Closed group room. Leave it clean; whiteboard wiped.',null,4),
 ('30000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002',null,'20000000-0000-4000-8000-000000000005','Study Room 2','study-room-2','study','room',4,true,'{"Whiteboard","Power sockets"}','Closed group room. Leave it clean; whiteboard wiped.',null,5),
 ('30000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000002',null,'20000000-0000-4000-8000-000000000006','Open study area','open-study-area','study','area',8,false,'{}','Quiet area. Seats are numbered; do not move belongings of others.',null,6),
 ('30000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000006','Table A (seat mode)','table-a','study','table',4,false,'{}','Seats on this table are booked individually.',null,7),
 ('30000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000010','20000000-0000-4000-8000-000000000006','Table B (whole table)','table-b','study','table',4,true,'{"Power sockets"}','This table is booked as a whole unit.',null,8);

insert into resources (space_id, parent_id, fairness_group_id, name, slug, category, kind, capacity, bookable, equipment, seat_label, sort_order)
select '10000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000006',
       'Seat A' || i, 'seat-a' || i, 'study', 'seat', 1, true, '{"Power socket"}', 'A' || i, 10 + i from generate_series(1, 4) i;
insert into resources (space_id, parent_id, fairness_group_id, name, slug, category, kind, capacity, bookable, equipment, seat_label, sort_order)
select '10000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000006',
       'Seat B' || i, 'seat-b' || i, 'study', 'seat', 1, false, '{}', 'B' || i, 20 + i from generate_series(1, 4) i;

-- Local demo only: open access so the synthetic residents can sign in.
update app_settings set value = 'true'::jsonb where key = 'access_enabled';
