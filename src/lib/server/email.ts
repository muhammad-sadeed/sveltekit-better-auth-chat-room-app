import { dev } from '$app/env';
import { RESEND_API_KEY, EMAIL_FROM } from '$app/env/private';

/** Sends via Resend's REST API. Without a key: dev logs the email, prod throws. */
export async function sendEmail(m: { to: string; subject: string; text: string; html: string }) {
	if (!RESEND_API_KEY || !EMAIL_FROM) {
		if (dev) {
			console.log(
				`[email] to=${m.to} code=${m.text.match(/\b\d{6}\b/)?.[0] ?? '-'} link=${m.text.match(/https?:\/\/\S+/)?.[0] ?? '-'} subject=${m.subject}`
			);
			return;
		}
		console.error('Email not configured: set RESEND_API_KEY and EMAIL_FROM');
		throw new Error('Email is not configured');
	}
	const res = await fetch('https://api.resend.com/emails', {
		method: 'POST',
		headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			from: EMAIL_FROM,
			to: [m.to],
			subject: m.subject,
			text: m.text,
			html: m.html
		})
	});
	if (!res.ok) throw new Error(`Resend failed with status ${res.status}`);
}
