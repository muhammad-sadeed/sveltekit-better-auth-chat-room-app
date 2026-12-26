import { useEffect, useRef, useState } from 'react';
import { ApiError } from '~/lib/api.ts';

// Our own throws are worded for people too (lib/apple.ts, lib/google-ios.ts).
const textOf = (e: unknown) => (e instanceof Error && e.message) || 'Something went wrong';

/**
 * One thing the screen is doing at a time: what's running (for the spinner) and what went wrong.
 * `fields`: the form fields on screen; an error about any other is shown as the form's.
 */
export function useAction(...fields: string[]) {
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);
	const running = useRef(false);
	const field = error instanceof ApiError ? error.field : undefined;

	async function run(job: () => Promise<unknown>, key = '') {
		if (running.current) return;
		running.current = true;
		setBusy(key);
		setError(null);
		try {
			await job();
		} catch (e) {
			setError(e);
		} finally {
			running.current = false;
			setBusy(null);
		}
	}

	return {
		run,
		busy,
		clear: () => setError(null),
		fieldError: (name: string) => (field === name ? textOf(error) : null),
		formError: error && !(field && fields.includes(field)) ? textOf(error) : null
	};
}

/** Seconds left before something can be asked for again. */
export function useCooldown(first = 0) {
	const [until, setUntil] = useState(() => Date.now() + first * 1000);
	const [now, setNow] = useState(() => Date.now());
	const left = Math.max(0, Math.ceil((until - now) / 1000));
	useEffect(() => {
		if (!left) return;
		const timer = setTimeout(() => setNow(Date.now()), 500);
		return () => clearTimeout(timer);
	}, [left, now]);
	return {
		left,
		start(seconds = 60) {
			setNow(Date.now());
			setUntil(Date.now() + seconds * 1000);
		}
	};
}
