import 'server-only';

export const mailEnabled = () => !!process.env.RESEND_API_KEY && !!process.env.MAIL_FROM;

/** Sends one email with PDF attachments through Resend (https://resend.com). */
export async function sendMail(opts: { to: string; subject: string; text: string; replyTo?: string; attachments: { filename: string; content: Buffer }[] }) {
  if (!mailEnabled()) throw new Error('Email is not set up. Add RESEND_API_KEY and MAIL_FROM in Vercel.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: process.env.MAIL_FROM, to: [opts.to], subject: opts.subject, text: opts.text,
      reply_to: opts.replyTo || undefined,
      attachments: opts.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })),
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Email was not sent: ${body?.message ?? res.statusText}`);
  }
}
