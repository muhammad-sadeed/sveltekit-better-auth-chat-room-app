import { expect, test } from 'bun:test';
import { CONTACT_EMAIL, OPERATOR } from './legal.ts';

test('the legal pages name an operator and a contact address', () => {
	expect(CONTACT_EMAIL).toMatch(/^\S+@\S+\.\S+$/);
	expect(OPERATOR).not.toBe('');
});
