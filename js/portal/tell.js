// No email goes to a client by itself (0092). What went to their portal and nobody has written to them about is listed
// here; the CRM writes the email, a person checks it and sends it, or says that none is needed.
import { store } from './store.js';
import { ALL_STAGES, esc, $, toast, noteTitle } from './core.js';
import { compose } from './mail-compose.js';
import { tr, trIn } from './i18n.js';

const PORTAL = 'https://brickandpane.co.uk';
export const untoldFor = async (pid = null) => { const all = store.clientUntold ? await store.clientUntold().catch(() => []) : []; return pid ? all.filter((x) => x.project_id === pid) : all; };
export const untoldText = (x) => `${noteTitle(x.title)}${x.kind === 'message' && x.body ? `: ${String(x.body).replace(/\s+/g, ' ').slice(0, 90)}` : ''}`;

export const untoldHtml = (items) => (!items.length ? '' : `<section class="callout ph-untold" data-untold aria-labelledby="untold-h">
    <h2 class="panel-h" id="untold-h">${tr('The client has had no email about this')}</h2>
    <ul>${items.map((x) => `<li>${esc(untoldText(x))}</li>`).join('')}</ul>
    <div class="btn-row"><button type="button" class="btn btn-sm" data-untold-write>${tr('Prepare the email')}</button><button type="button" class="btn btn-sm btn-ghost" data-untold-skip>${tr('No email needed')}</button></div>
  </section>`);

// The email in the client's language, from what is in the portal: no dates, no promises, nothing the portal does not say.
export function untoldEmail(items, project, documents = []) {
  const lang = items.some((x) => x.lang === 'pl') ? 'pl' : 'en', T = (s, v) => trIn(lang, s, v);
  const after = (x) => String(x.title).slice(String(x.title).indexOf(': ') + 2);
  const line = (x) => {
    if (x.kind === 'stage') {
      const end = String(x.title).split(': ').pop().toLowerCase(), s = ALL_STAGES.find((y) => y.label.toLowerCase() === end || y.id.replace(/_/g, ' ') === end);
      return T('The project is now at this stage: {stage}.', { stage: T(s ? s.label : after(x)) }) + (x.body ? ` ${T(x.body)}` : '');
    }
    if (x.kind === 'message') return T('A message from us: “{text}”', { text: x.body });
    if (x.kind === 'change') return /^Proposed change: |^Change for your approval: /.test(x.title) ? T('We propose a change: {title}. Tell us by email or phone if you agree.', { title: after(x) }) : T('A change on the project: {title}.', { title: after(x) });
    const asks = documents.some((d) => d.title === after(x) && d.approval === 'pending' && !d.superseded_at);
    return T('A new document: {title}.', { title: after(x) }) + (asks ? ` ${T('Tell us by email or phone if you accept it or want something changed.')}` : '');
  };
  const first = String(items[0].who || '').trim().split(/\s+/)[0];
  const text = [lang === 'pl' || !first ? T('Hello,') : `Hello ${first},`, '', T('Here is what is new on your project {name}:', { name: project.name }), '', ...items.map((x) => `- ${line(x)}`), '',
    T('You can see it in your portal: {link}', { link: `${PORTAL}/${lang === 'pl' ? 'pl/' : ''}portal.html#/p/${project.id}` }), '', T('If anything is unclear, just reply to this email.')].join('\n');
  return { to: [...new Set(items.flatMap((x) => x.to_addrs || []))].join(', '), subject: T('News on your project {ref}', { ref: project.ref }), text };
}

export function bindUntold(root, items, project, documents = []) {
  $('[data-untold-write]', root)?.addEventListener('click', () => compose({ mode: 'new', pid: project.id, pidLabel: `${project.ref} · ${project.name}`, ...untoldEmail(items, project, documents) }));
  $('[data-untold-skip]', root)?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await store.clientTold(project.id); toast(tr('Marked: no email needed.'), { tone: 'ok' }); } catch (err) { e.target.disabled = false; toast(tr(err.message), { tone: 'error' }); }
  });
}
