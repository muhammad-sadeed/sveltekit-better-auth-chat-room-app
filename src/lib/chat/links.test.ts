import { describe, expect, test } from 'bun:test';
import { splitLinks, splitMessage } from './links.ts';

const links = (t: string) =>
	splitLinks(t)
		.filter((s) => s.link)
		.map((s) => s.text);

describe('splitLinks', () => {
	test('finds http(s) URLs and keeps the text intact', () => {
		const t = 'see https://a.com/x?y=1#z and HTTP://b.org.';
		expect(links(t)).toEqual(['https://a.com/x?y=1#z', 'HTTP://b.org']);
		expect(
			splitLinks(t)
				.map((s) => s.text)
				.join('')
		).toBe(t);
	});

	test('leaves trailing punctuation and unbalanced brackets out', () => {
		expect(links('(https://a.com).')).toEqual(['https://a.com']);
		expect(links('https://en.wikipedia.org/wiki/A_(b)')).toEqual([
			'https://en.wikipedia.org/wiki/A_(b)'
		]);
		expect(links('(see https://a.com/(x)))!?')).toEqual(['https://a.com/(x)']);
		expect(links('[https://a.com], {https://b.com}…')).toEqual(['https://a.com', 'https://b.com']);
	});

	test('refuses other schemes, userinfo, junk and markup', () => {
		for (const t of [
			'javascript:alert(1)',
			'data:text/html,x',
			'file:///etc/passwd',
			'www.example.com',
			'xhttps://a.com',
			'https://',
			'https://google.com@evil.com/x',
			'https://user:pw@evil.com',
			'<img src=x onerror=alert(1)>'
		])
			expect(links(t)).toEqual([]);
		expect(links('https://a.com"onclick=alert(1)')).toEqual(['https://a.com']);
		expect(links('https://a.com<img>')).toEqual(['https://a.com']);
		expect(links('https://a.com/\u202egpj.exe')).toEqual(['https://a.com/']);
	});

	test('caps links per message and stays fast on hostile input', () => {
		expect(links('https://a.com '.repeat(50))).toHaveLength(20);
		const start = performance.now();
		splitMessage('https://a.com/' + ')'.repeat(4000), true);
		splitMessage('https://a@b '.repeat(330), true);
		splitMessage('\n ' + ' '.repeat(4000) + '\n'.repeat(4000), true);
		expect(performance.now() - start).toBeLessThan(200);
	});
});

describe('splitMessage', () => {
	test('mentions only in rooms, never inside a link', () => {
		const t = '@sara look https://a.com/?u=@bobby';
		expect(splitMessage(t, true)).toEqual([
			{ text: '@sara', mention: 'sara' },
			{ text: ' look ' },
			{ text: 'https://a.com/?u=@bobby', link: true }
		]);
		expect(splitMessage(t)[0]).toEqual({ text: '@sara look ' });
	});

	test('caps mentions across segments', () => {
		const t = '@sara https://a.com '.repeat(20) + '@sara';
		expect(splitMessage(t, true).filter((s) => s.mention)).toHaveLength(20);
	});

	test('keeps line breaks but cuts long blank runs', () => {
		expect(splitMessage('a\nb\n\nc')).toEqual([{ text: 'a\nb\n\nc' }]);
		expect(splitMessage('a' + '\n'.repeat(500) + 'b')).toEqual([{ text: 'a\n\n\nb' }]);
		expect(splitMessage('a' + '\n \n\t'.repeat(100) + 'b')).toEqual([{ text: 'a\n\n\nb' }]);
	});
});
