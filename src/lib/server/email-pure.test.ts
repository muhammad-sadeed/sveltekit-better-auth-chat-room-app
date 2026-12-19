import { expect, test } from 'bun:test';
import { codeEmail } from './email-pure.ts';

test('code appears in subject, text and html', () => {
	const m = codeEmail('123456');
	expect(m.subject).toContain('123456');
	expect(m.text).toContain('123456');
	expect(m.html).toContain('123456');
});

test('non-digits never reach the html', () => {
	const m = codeEmail('<script>alert(1)</script>12');
	expect(m.html).not.toContain('<script>');
	expect(m.html).toContain('>112</p>');
	expect(m.text).not.toContain('script');
});
