/** Dependency-free so it can be unit tested (email.ts imports SvelteKit env). */
export function codeEmail(code: string) {
	// Only digits ever reach the HTML; anything else is dropped rather than escaped.
	const safe = code.replace(/\D/g, '').slice(0, 10);
	const subject = `${safe} is your P2P Chat verification code`;
	const text = `Your P2P Chat verification code is ${safe}.\n\nIt expires in 10 minutes. If you didn't sign up, ignore this email.`;
	const html =
		`<div style="font-family:system-ui,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#111">` +
		`<p style="margin:0 0 12px">Your P2P Chat verification code:</p>` +
		`<p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:8px">${safe}</p>` +
		`<p style="margin:0;color:#555;font-size:13px">It expires in 10 minutes. If you didn't sign up, ignore this email.</p></div>`;
	return { subject, text, html };
}

/** Reset link mail. Token is restricted to URL-safe chars so nothing else reaches the HTML or URL. */
export function resetEmail(origin: string, token: string) {
	const url = `${new URL(origin).origin}/reset?token=${token.replace(/[^A-Za-z0-9_-]/g, '')}`;
	const subject = 'Reset your P2P Chat password';
	const text = `Open this link to set a new P2P Chat password:\n\n${url}\n\nIt expires in 1 hour and works once. If you didn't ask to reset your password, ignore this email. Your password stays the same.`;
	const html =
		`<div style="font-family:system-ui,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#111">` +
		`<p style="margin:0 0 16px">Someone asked to reset your P2P Chat password.</p>` +
		`<p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#111;color:#fff;text-decoration:none">Set a new password</a></p>` +
		`<p style="margin:0;color:#555;font-size:13px">It expires in 1 hour and works once. If you didn't ask, ignore this email. Your password stays the same.</p></div>`;
	return { subject, text, html, url };
}
