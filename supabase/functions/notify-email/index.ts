// Supabase Edge Function: email a notification when a row is inserted into public.notifications.
// Called by the trigger in supabase/migrations/0006_notify_email_trigger.sql (pg_net) on every new notification.
// Deploy with: supabase functions deploy notify-email --no-verify-jwt
// Secrets: RESEND_API_KEY, MAIL_FROM (e.g. "Brick & Pane <projects@brickandpane.co.uk>"), PORTAL_URL,
// plus SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (provided automatically).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const PORTAL_URL = Deno.env.get('PORTAL_URL') ?? 'https://brickandpane.co.uk/portal.html';

// The email in the reader's language (0071, BP-K-19): the fixed opening of a notification and the frame around it.
// The name after the opening (a project, a document, a subject) stays as it was written.
const PL_HEADS: [string, string][] = [
  ['New project: ', 'Nowy projekt: '], ['Client uploaded: ', 'Klient dodał plik: '], ['Client message: ', 'Wiadomość od klienta: '],
  ['Approved: ', 'Zaakceptowane: '], ['Changes requested: ', 'Prośba o zmiany: '], ['New message: ', 'Nowa wiadomość: '],
  ['New document: ', 'Nowy dokument: '], ['Approval needed: ', 'Potrzebna akceptacja: '], ['Task for you: ', 'Zadanie dla Ciebie: '],
  ['You now look after: ', 'Teraz prowadzisz: '], ['An email for you to answer: ', 'Mail do Twojej odpowiedzi: '], ['New email: ', 'Nowy mail: '],
  ['You were mentioned: ', 'Wspomniano o Tobie: '], ['Payment received: ', 'Wpłata: '], ['Client added openings: ', 'Klient dodał otwory: '],
  ["You've been added to ", 'Dodano Cię do projektu '],
];
// "<project>: <stage label>" and "<project>: dates updated" (0024 stage_label, 0010/0072 dates): the end in Polish.
const PL_TAILS: [string, string][] = [
  ['Received', 'Przyjęty'], ['Technical review', 'Weryfikacja techniczna'], ['Questions for you', 'Pytania do Ciebie'], ['Quote issued', 'Oferta wysłana'],
  ['Order confirmed', 'Zamówienie potwierdzone'], ['Site survey', 'Wizja lokalna'], ['Drawings for approval', 'Rysunki do akceptacji'],
  ['In production', 'W produkcji'], ['Delivery scheduled', 'Dostawa zaplanowana'], ['Installation', 'Montaż'], ['Handover', 'Przekazanie'],
  ['Completed', 'Zakończone'], ['On hold', 'Wstrzymany'], ['Closed', 'Zamknięty'], ['dates updated', 'zmiana dat'],
];
export const localTitle = (t: string, lang: string) => {
  if (lang !== 'pl') return t;
  const h = PL_HEADS.find(([en]) => t.startsWith(en));
  if (h) return h[1] + t.slice(h[0].length);
  const tail = PL_TAILS.find(([en]) => t.endsWith(': ' + en));
  return tail ? t.slice(0, t.length - tail[0].length) + tail[1] : t;
};
const FRAME = {
  en: { head: 'Brick &amp; Pane · Project update', open: 'Open in your project portal', openStaff: 'Open in the CRM', foot: 'You can change email notifications in Settings in the portal.' },
  pl: { head: 'Brick &amp; Pane · Aktualizacja projektu', open: 'Otwórz w portalu projektu', openStaff: 'Otwórz w CRM', foot: 'Powiadomienia e-mail zmienisz w Ustawieniach w portalu.' },
};
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

Deno.serve(async (req) => {
  // The caller only says which notification to send. Everything else is read from the database, so a forged
  // request cannot put its own text in an email, and each notification is emailed once, while it is fresh.
  const payload = await req.json().catch(() => ({}));
  if (payload.type !== 'INSERT' || typeof payload.record?.id !== 'string') return new Response('ignored', { status: 200 });
  const { data: n } = await supabase.from('notifications').select('*').eq('id', payload.record.id).maybeSingle();
  if (!n || n.emailed_at || Date.now() - new Date(n.created_at).getTime() > 10 * 60e3) return new Response('skipped', { status: 200 });

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', n.user_id).single();
  if (!profile?.notify_email) return new Response('opted out', { status: 200 });

  const { data: user } = await supabase.auth.admin.getUserById(n.user_id);
  const to = user?.user?.email;
  if (!to) return new Response('no email', { status: 200 });

  const lang = profile.lang === 'pl' ? 'pl' : 'en', w = FRAME[lang], title = localTitle(n.title, lang);
  const base = profile.role === 'staff' ? PORTAL_URL.replace('portal.html', 'admin.html') : PORTAL_URL;
  const link = n.project_id ? `${base}#/p/${n.project_id}` : base;
  const html = `
    <div style="font-family:Helvetica,Arial,sans-serif;color:#1c1b1a;max-width:560px">
      <p style="font-size:13px;color:#6f6a62;margin:0 0 16px">${w.head}</p>
      <h1 style="font-size:20px;font-weight:600;margin:0 0 12px">${escape(title)}</h1>
      ${n.body ? `<p style="font-size:15px;line-height:1.5;margin:0 0 20px">${escape(n.body)}</p>` : ''}
      <p><a href="${link}" style="display:inline-block;background:#8b3a26;color:#fff;padding:12px 18px;text-decoration:none">${profile.role === 'staff' ? w.openStaff : w.open}</a></p>
      <p style="font-size:12px;color:#6f6a62;margin-top:24px">${w.foot}</p>
    </div>`;

  // Claim the notification before sending: of two calls racing for the same id, only one gets the row back.
  const { data: claimed } = await supabase.from('notifications').update({ emailed_at: new Date().toISOString() })
    .eq('id', n.id).is('emailed_at', null).select('id');
  if (!claimed?.length) return new Response('skipped', { status: 200 });

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('MAIL_FROM'), to, subject: title, html }),
  });
  if (!res.ok) {
    await supabase.from('notifications').update({ emailed_at: null }).eq('id', n.id); // a retry may send it
    return new Response(`mail failed: ${await res.text()}`, { status: 502 });
  }
  return new Response('sent', { status: 200 });
});
