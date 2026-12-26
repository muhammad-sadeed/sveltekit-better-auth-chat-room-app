/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { createOutbox } from './dm-outbox.ts';

test('sends in order, keeps a failed one until retried', async () => {
	const sent: string[] = [];
	let down = true;
	const failed: string[] = [];
	const box = createOutbox(
		async (_, m) => {
			if (down && m.text === 'one') throw new Error('offline');
			sent.push(m.text);
		},
		(e) => (e as Error).message,
		(u, why) => failed.push(`${u}:${why}`)
	);
	const a = box.add('sara', { text: 'one' });
	const b = box.add('sara', { text: 'two' });
	await Promise.all([a, b]);
	expect(sent).toEqual(['two']);
	expect(failed).toEqual(['sara:offline']);
	const [left] = box.get('sara');
	expect(left.failed).toBe('offline');
	down = false;
	await box.retry('sara', left.key);
	expect(sent).toEqual(['two', 'one']);
	expect(box.get('sara')).toHaveLength(0);
});

test('what was discarded or signed out is not sent', async () => {
	const sent: string[] = [];
	const box = createOutbox(
		async (_, m) => void sent.push(m.text),
		() => ''
	);
	const a = box.add('sara', { text: 'one' });
	box.clear();
	await a;
	expect(sent).toEqual([]);
});

test('a retry keeps the id the server knows the message by; two alike get their own', async () => {
	const cids: string[] = [];
	const box = createOutbox(
		async (_, m) => {
			cids.push(m.cid);
			if (cids.length === 1) throw new Error('answer lost');
		},
		() => 'lost'
	);
	await box.add('sara', { text: 'ok' });
	await box.retry('sara', box.get('sara')[0].key);
	await box.add('sara', { text: 'ok' });
	expect(cids[0]).toMatch(/^[\w-]{8,64}$/);
	expect(cids[1]).toBe(cids[0]);
	expect(cids[2]).not.toBe(cids[0]);
});
