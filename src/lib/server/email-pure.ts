/** Dependency-free so it can be unit tested (email.ts imports SvelteKit env). */

// App dark theme (layout.css `.dark`): background, card, border, foreground, muted, primary.
const C = {
	bg: '#0a0a0a',
	card: '#171717',
	bubble: '#262626',
	border: '#2a2a2a',
	fg: '#fafafa',
	muted: '#a1a1a1',
	primary: '#e5e5e5',
	onPrimary: '#171717'
};
const FONT = `'Figtree',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;

/**
 * Table layout + inline styles (what email clients support). Callers pass only trusted markup:
 * fixed strings, digits, or a URL already restricted to URL-safe chars.
 */
function layout(o: {
	origin: string;
	preheader: string;
	title: string;
	message: string;
	action: string;
	note: string;
}) {
	// The app's chat-bubble backdrop (chat-backdrop.svelte, dark) as a hosted tile: email clients
	// don't render inline SVG. Clients that drop background images (Outlook desktop) show plain bg.
	const tile = `${new URL(o.origin).origin}/email-bg.png`;
	const backdrop = `background-color:${C.bg};background-image:url('${tile}');background-repeat:repeat;background-size:200px 200px`;
	return (
		`<!doctype html><html lang="en"><head><meta charset="utf-8">` +
		`<meta name="viewport" content="width=device-width,initial-scale=1">` +
		// Ask clients not to auto-invert: the mail is already dark.
		`<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">` +
		`<title>${o.title}</title></head>` +
		`<body style="margin:0;padding:0;${backdrop};color:${C.fg};font-family:${FONT}">` +
		`<div style="display:none;max-height:0;overflow:hidden;opacity:0">${o.preheader}</div>` +
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" background="${tile}" bgcolor="${C.bg}" style="${backdrop}"><tr><td align="center" style="padding:48px 16px">` +
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px">` +
		// Wordmark
		`<tr><td style="padding:0 4px 20px;font-size:15px;font-weight:600;color:${C.fg};letter-spacing:-0.01em">` +
		`<img src="${new URL(o.origin).origin}/email-logo.png" width="22" height="22" alt="" style="display:inline-block;width:22px;height:22px;margin-right:8px;vertical-align:middle;border:0">` +
		`<span style="vertical-align:middle;font-size:18px">burble</span></td></tr>` +
		// Card
		`<tr><td style="background:${C.card};border:1px solid ${C.border};border-radius:24px;padding:32px 28px">` +
		`<h1 style="margin:0 0 20px;font-size:20px;line-height:28px;font-weight:600;color:${C.fg}">${o.title}</h1>` +
		// The message reads like an incoming chat bubble (the app's backdrop motif).
		`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr>` +
		`<td style="background:${C.bubble};border-radius:18px 18px 18px 4px;padding:12px 16px;font-size:15px;line-height:22px;color:${C.fg}">${o.message}</td>` +
		`</tr></table>` +
		o.action +
		`<p style="margin:24px 0 0;font-size:13px;line-height:20px;color:${C.muted}">${o.note}</p>` +
		`</td></tr>` +
		`<tr><td style="padding:20px 4px 0;font-size:12px;line-height:18px;color:${C.muted}">Sent by Burble. You can't reply to this email.</td></tr>` +
		`</table></td></tr></table></body></html>`
	);
}

export function codeEmail(origin: string, code: string) {
	// Only digits ever reach the HTML; anything else is dropped rather than escaped.
	const safe = code.replace(/\D/g, '').slice(0, 10);
	const subject = `${safe} is your Burble verification code`;
	const text = `Your Burble verification code is ${safe}.\n\nIt expires in 10 minutes. If you didn't sign up, ignore this email.`;
	const html = layout({
		origin,
		preheader: `Your code is ${safe}. It expires in 10 minutes.`,
		title: 'Confirm your email',
		message: 'Here is your code. Enter it in the app to confirm your email.',
		action:
			`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
			`<td align="center" style="background:${C.bg};border:1px solid ${C.border};border-radius:16px;padding:20px 12px">` +
			`<p style="margin:0;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:34px;line-height:40px;font-weight:600;letter-spacing:10px;padding-left:10px;color:${C.fg}">${safe}</p>` +
			`</td></tr></table>`,
		note: "It expires in 10 minutes. If you didn't sign up, ignore this email."
	});
	return { subject, text, html };
}

/** Reset link mail. Token is restricted to URL-safe chars so nothing else reaches the HTML or URL. */
export function resetEmail(origin: string, token: string) {
	const url = `${new URL(origin).origin}/reset?token=${token.replace(/[^A-Za-z0-9_-]/g, '')}`;
	const subject = 'Reset your Burble password';
	const text = `Open this link to set a new Burble password:\n\n${url}\n\nIt expires in 1 hour and works once. If you didn't ask to reset your password, ignore this email. Your password stays the same.`;
	const html = layout({
		origin,
		preheader: 'Set a new password. The link expires in 1 hour.',
		title: 'Reset your password',
		message: 'Someone asked to reset your password. If it was you, set a new one below.',
		action:
			`<table role="presentation" cellpadding="0" cellspacing="0"><tr>` +
			`<td style="background:${C.primary};border-radius:10px">` +
			`<a href="${url}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:600;color:${C.onPrimary};text-decoration:none;border-radius:10px">Set a new password</a>` +
			`</td></tr></table>` +
			`<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:${C.muted};word-break:break-all">Or paste this link: <a href="${url}" style="color:${C.fg}">${url}</a></p>`,
		note: "It expires in 1 hour and works once. If you didn't ask, ignore this email and your password stays the same."
	});
	return { subject, text, html, url };
}
