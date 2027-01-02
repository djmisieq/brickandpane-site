alter table public.profiles
  add column mail_signature_name text,
  add column mail_signature_title text,
  add column mail_signature_phone text;

alter table public.mail_accounts add column mail_signature_phone text;

update public.profiles p
set mail_signature_name = v.name, mail_signature_title = v.title, mail_signature_phone = v.phone
from auth.users u
join (values
  ('kate@brickandpane.co.uk', 'Kate Zadroga', 'Project Manager, Brick & Pane', '+48 504 558 018'),
  ('chris@brickandpane.co.uk', 'Christopher Rozek', 'Brick & Pane, Windows, Doors & Glazing', '+44 7575 626 775')
) v(email, name, title, phone) on lower(u.email) = v.email
where p.id = u.id and p.role = 'staff';
