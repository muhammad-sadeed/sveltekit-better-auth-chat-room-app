import { describe, expect, test } from 'bun:test';
import { ObjectId } from 'mongodb';
import {
	docJson,
	redactedField,
	userFilterClauses,
	usersFilter,
	valueCandidates
} from './admin-pure.ts';
import { escapeRegex, isAdminIn, userIdArg } from './admin-pure.ts';

describe('isAdminIn', () => {
	test('matches listed ids only', () => {
		expect(isAdminIn(['a1', 'b2'], 'a1')).toBe(true);
		expect(isAdminIn(['a1'], 'x')).toBe(false);
		expect(isAdminIn([], 'a1')).toBe(false);
		expect(isAdminIn(['a1'], null)).toBe(false);
		expect(isAdminIn([''], '')).toBe(false);
	});
});

describe('escapeRegex', () => {
	test('neutralizes metacharacters', () => {
		const q = 'a.b*(c)[d]+?^$|\\';
		expect(new RegExp(escapeRegex(q)).test(q)).toBe(true);
		expect(new RegExp(`^${escapeRegex('a.c')}$`).test('abc')).toBe(false);
	});
});

describe('userIdArg', () => {
	test('lowercases so an uppercased admin id still matches the admin list', () => {
		expect(userIdArg.parse('6AD47296CE5608662F7037F8')).toBe('6ad47296ce5608662f7037f8');
	});
	test('rejects anything but a 24-hex id', () => {
		for (const v of ['', 'abc', '6ad47296ce5608662f7037f', 'zzd47296ce5608662f7037f8', { $ne: 1 }])
			expect(userIdArg.safeParse(v).success).toBe(false);
	});
});

describe('docJson', () => {
	test('redacts secrets at any depth, keeps the rest', () => {
		const doc = {
			_id: new ObjectId('6ad47296ce5608662f7037f8'),
			token: 'abc',
			password: 'h',
			accessToken: 'a',
			value: '123456',
			nested: { idToken: 'x', ok: 1 },
			list: [{ refreshToken: 'r', name: 'n' }]
		};
		const json = docJson(doc);
		for (const secret of ['abc', '"h"', '"a"', '123456', '"x"', '"r"'])
			expect(json).not.toContain(secret);
		const o = JSON.parse(json);
		expect(o._id).toBe('6ad47296ce5608662f7037f8');
		expect(o.token).toBe('[redacted]');
		expect(o.nested).toEqual({ idToken: '[redacted]', ok: 1 });
		expect(o.list[0].name).toBe('n');
		expect(JSON.parse(docJson({ identifier: 'reset-password:tok' })).identifier).toBe('[redacted]');
		expect(JSON.parse(docJson({ token: 't', key: 'k' }))).toEqual({
			token: '[redacted]',
			key: '[redacted]'
		});
		const sub = JSON.parse(
			docJson({ endpoint: 'https://x', p256dh: 'k', auth: 's', ntfy: 't', userId: 'u' })
		);
		expect(sub).toEqual({
			endpoint: '[redacted]',
			ntfy: '[redacted]',
			p256dh: '[redacted]',
			auth: '[redacted]',
			userId: 'u'
		});
	});
	test('dates, buffers, binary', () => {
		const o = JSON.parse(
			docJson({
				at: new Date('2026-01-02T03:04:05Z'),
				buf: Buffer.from('abcd'),
				bad: new Date('x')
			})
		);
		expect(o.at).toBe('2026-01-02T03:04:05.000Z');
		expect(o.buf).toBe('<binary 4 bytes>');
		expect(o.bad).toBeNull();
	});
	test('truncates', () => {
		const j = docJson({ a: 'x'.repeat(50_000) });
		expect(j.length).toBeLessThan(20_100);
		expect(j.endsWith('truncated')).toBe(true);
	});
});

describe('redactedField', () => {
	test('flags secret fields, also nested', () => {
		expect(redactedField('token')).toBe(true);
		expect(redactedField('a.Password')).toBe(true);
		expect(redactedField('email')).toBe(false);
	});
});

describe('valueCandidates', () => {
	test('string always; ObjectId, number, boolean when they fit', () => {
		expect(valueCandidates('abc')).toEqual(['abc']);
		const c = valueCandidates('6ad47296ce5608662f7037f8');
		expect(c.length).toBe(2);
		expect(c[1]).toBeInstanceOf(ObjectId);
		expect(valueCandidates('42')).toEqual(['42', 42]);
		expect(valueCandidates('true')).toEqual(['true', true]);
		expect(valueCandidates(' ')).toEqual([' ']);
	});
});

describe('userFilterClauses', () => {
	const def = usersFilter.parse(undefined);
	test('default is empty', () => {
		expect(userFilterClauses(def, {})).toEqual([]);
	});
	test('verified, username, provider, dates', () => {
		const id = '6ad47296ce5608662f7037f8';
		const c = userFilterClauses(
			{
				...def,
				verified: 'no',
				username: 'no',
				provider: 'google',
				joinedAfter: '2026-01-01',
				joinedBefore: '2026-01-31'
			},
			{ profileIds: [id, 'bad'], providerUserIds: [id] }
		);
		expect(c[0]).toEqual({ emailVerified: { $ne: true } });
		expect(c[1]).toEqual({ _id: { $nin: [new ObjectId(id)] } });
		expect(c[2]).toEqual({ _id: { $in: [new ObjectId(id)] } });
		expect(c[3]).toEqual({
			createdAt: { $gte: new Date('2026-01-01T00:00:00Z'), $lt: new Date('2026-02-01T00:00:00Z') }
		});
	});
	test('rejects bad dates', () => {
		expect(usersFilter.safeParse({ joinedAfter: 'nope' }).success).toBe(false);
	});
});
