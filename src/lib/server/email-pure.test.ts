import { expect, test } from 'bun:test';
import { codeEmail, resetEmail } from './email-pure.ts';

test('code appears in subject, text and html', () => {
	const m = codeEmail('https://app.example', '123456');
	expect(m.subject).toContain('123456');
	expect(m.text).toContain('123456');
	expect(m.html).toContain('123456');
});

test('non-digits never reach the html', () => {
	const m = codeEmail('https://app.example', '<script>alert(1)</script>12');
	expect(m.html).not.toContain('<script>');
	expect(m.html).toContain('>112</p>');
	expect(m.text).not.toContain('script');
});

test('reset link uses only the origin and a URL-safe token', () => {
	const m = resetEmail('https://app.example/some/path?x=1', 'abc"><script>-_9');
	expect(m.url).toBe('https://app.example/reset?token=abcscript-_9');
	expect(m.html).toContain(`href="${m.url}"`);
	expect(m.html).not.toContain('<script>');
	expect(m.text).toContain(m.url);
});

test('backdrop tile comes from the app origin only', () => {
	const m = codeEmail('https://app.example/x?y=1', '123456');
	expect(m.html).toContain("url('https://app.example/email-bg.png')");
	expect(m.html).toContain('background="https://app.example/email-bg.png"');
});
