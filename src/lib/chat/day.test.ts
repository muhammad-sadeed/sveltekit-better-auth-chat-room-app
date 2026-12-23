import { describe, expect, test } from 'bun:test';
import { dayLabel } from './day.ts';

const at = (y: number, m: number, d: number, h = 12, min = 0) =>
	new Date(y, m - 1, d, h, min).getTime();
const now = at(2026, 12, 23, 15);

describe('dayLabel', () => {
	test('nothing inside one day, or above a first message from today', () => {
		expect(dayLabel(at(2026, 12, 23, 9), undefined, now)).toBeNull();
		expect(dayLabel(at(2026, 12, 20, 9), at(2026, 12, 20, 8), now)).toBeNull();
	});
	test('two minutes across midnight is a new day', () => {
		expect(dayLabel(at(2026, 12, 23, 0, 1), at(2026, 12, 22, 23, 59), now)).toBe('Today');
	});
	test('yesterday, weekday, date, date with year', () => {
		expect(dayLabel(at(2026, 12, 22, 23), undefined, now)).toBe('Yesterday');
		expect(dayLabel(at(2026, 12, 17), undefined, now)).toBe(
			new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(at(2026, 12, 17))
		);
		expect(dayLabel(at(2026, 12, 16), undefined, now)).toContain('16');
		expect(dayLabel(at(2026, 12, 16), undefined, now)).not.toContain('2026');
		expect(dayLabel(at(2025, 12, 23), undefined, now)).toContain('2025');
	});
});
