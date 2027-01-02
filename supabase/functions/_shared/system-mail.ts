import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { SentWriter } from './imap-append.ts';
import { mailboxSignature } from './mail-signature.ts';
import { HOST, htmlToText, secretName } from './mail-sync.ts';
import { buildMessage, newMessageId, Smtp, UnclearError } from './smtp.ts';

type Notification = { to: string; subject: string; html: string; replyTo: string };

export async function deliverSystemMail(db: SupabaseClient, notification: Notification) {
  const from = Deno.env.get('MAIL_FROM') ?? '';
  const address = (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
  const { data: account, error } = await db.from('mail_accounts').select('address, mail_signature_phone')
    .eq('address', address).eq('enabled', true).maybeSingle();
  if (error) return new Response('Mailbox configuration unavailable', { status: 503 });

  if (!account) {
    // Transactional senders are not Zimbra mailboxes. Keep their provider and reply address.
    const signature = mailboxSignature('contact@brickandpane.co.uk');
    try {
      return await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, reply_to: notification.replyTo, to: notification.to, subject: notification.subject,
          html: notification.html + signature.html, text: `${htmlToText(notification.html)}\n\n${signature.text}` }),
      });
    } catch {
      console.warn('Transactional email: delivery result unknown');
      return new Response('Delivery result unknown', { status: 202 });
    }
  }

  const { data: owner, error: ownerError } = await db.rpc('mail_box_owner', { addr: address });
  const { data: profile, error: profileError } = owner ? await db.from('profiles')
    .select('full_name, mail_signature_name, mail_signature_title, mail_signature_phone').eq('id', owner).maybeSingle()
    : { data: null, error: null };
  const pass = Deno.env.get(secretName(address));
  if (ownerError || profileError || (owner && !profile) || !pass || Deno.env.get('MAIL_SEND') === 'off') {
    return new Response('Mailbox unavailable', { status: 503 });
  }
  const signature = mailboxSignature(address, profile, account.mail_signature_phone);
  const mail = { from: address, fromName: signature.name, to: [notification.to], replyTo: notification.replyTo,
    subject: notification.subject, text: `${htmlToText(notification.html)}\n\n${signature.text}`,
    html: notification.html + signature.html, messageId: newMessageId(address) };
  let raw: string;
  try {
    raw = await buildMessage(mail);
    const smtp = await Smtp.connect();
    await smtp.send(address, pass, mail, raw);
  } catch (error) {
    if (error instanceof UnclearError) {
      // Keep the claim: another attempt could send the same notification again.
      console.warn('System email: delivery result unknown', { address });
      return new Response('Delivery result unknown', { status: 202 });
    }
    return new Response('Mailbox did not accept the email', { status: 502 });
  }

  if (Deno.env.get('MAIL_APPEND') !== 'off') {
    let writer: SentWriter | null = null;
    try {
      writer = await SentWriter.open(HOST);
      await writer.login(address, pass);
      await writer.appendSent(raw);
    } catch { console.warn('System email: could not append Sent copy', { address }); }
    finally { await writer?.logout(); }
  }
  return new Response('Mail accepted', { status: 200 });
}
