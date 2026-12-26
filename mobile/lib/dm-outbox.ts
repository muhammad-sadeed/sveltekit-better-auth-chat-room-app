import { newId } from '#src/chat/protocol.ts';

// Messages on their way out. They're kept until the server has them, so nothing typed is lost.

export type OutPhoto = { uri: string; data: string; w: number; h: number };
export type Pending = {
	key: string;
	/** For the server: a retry of a message it already has isn't stored again. */
	cid: string;
	text: string;
	photo?: OutPhoto;
	re?: string;
	ts: number;
	/** Why it wasn't sent; it waits for a retry. */
	failed?: string;
};

const NONE: readonly Pending[] = [];

export function createOutbox(
	send: (username: string, message: Pending) => Promise<void>,
	errorText: (e: unknown) => string,
	onFail: (username: string, why: string) => void = () => {}
) {
	const lists = new Map<string, readonly Pending[]>();
	const queues = new Map<string, Promise<void>>();
	const listeners = new Set<() => void>();
	let count = 0;

	const get = (username: string) => lists.get(username) ?? NONE;
	function set(username: string, list: readonly Pending[]) {
		lists.set(username, list);
		listeners.forEach((fn) => fn());
	}
	const remove = (username: string, key: string) =>
		set(
			username,
			get(username).filter((m) => m.key !== key)
		);
	/** One at a time per friend, so they arrive in the order they were written. */
	function run(username: string, message: Pending) {
		const next = (queues.get(username) ?? Promise.resolve()).then(async () => {
			if (!get(username).includes(message)) return; // discarded, or signed out
			try {
				await send(username, message);
				remove(username, message.key);
			} catch (e) {
				if (!get(username).includes(message)) return;
				const why = errorText(e);
				set(
					username,
					get(username).map((m) => (m === message ? { ...m, failed: why } : m))
				);
				onFail(username, why);
			}
		});
		queues.set(username, next);
		return next;
	}

	return {
		get,
		remove,
		subscribe(fn: () => void) {
			listeners.add(fn);
			return () => void listeners.delete(fn);
		},
		add(username: string, message: { text?: string; photo?: OutPhoto; re?: string }) {
			const pending = {
				...message,
				key: `out-${++count}`,
				cid: newId(),
				text: message.text ?? '',
				ts: Date.now()
			};
			set(username, [...get(username), pending]);
			return run(username, pending);
		},
		retry(username: string, key: string) {
			const old = get(username).find((m) => m.key === key);
			if (!old?.failed) return Promise.resolve();
			const again = { ...old, failed: undefined };
			set(
				username,
				get(username).map((m) => (m === old ? again : m))
			);
			return run(username, again);
		},
		clear() {
			lists.clear();
			listeners.forEach((fn) => fn());
		}
	};
}
