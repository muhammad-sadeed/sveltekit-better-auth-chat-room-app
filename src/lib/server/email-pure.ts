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
