/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import {
	CallEngine,
	NO_MIC,
	duration,
	type CallDeps,
	type CallRoom,
	type Mic
} from './call-engine.ts';
import type { CallState } from './types.ts';

// Phones against a small copy of the server's rules (src/lib/calls.remote.ts), in fake time.

class Refused extends Error {
	constructor(
		readonly status: number,
		message = ''
	) {
		super(message);
	}
}

type Doc = {
	from: string;
	to: string;
	startedAt: number;
	expiresAt: number;
	accepted?: boolean;
	ended?: 'declined' | 'ended';
	id: number;
};
class Server {
	calls = new Map<string, Doc>();
	strangers = new Set<string>();
	count = 0;
	log: string[] = [];
	#pair = (a: string, b: string) => [a, b].sort().join('+');
	#live(a: string, b: string) {
		const d = this.calls.get(this.#pair(a, b));
		return d && !d.ended && d.expiresAt > Date.now() ? d : undefined;
	}
	#answer(me: string, other: string) {
		const d = this.#live(me, other);
		if (!d || d.to !== me || d.accepted) return false;
		d.accepted = true;
		d.expiresAt = Infinity;
		return true;
	}
	run(me: string, name: string, arg: unknown): unknown {
		const other = (typeof arg === 'string' ? arg : (arg as { username?: string })?.username) ?? '';
		if (!['callState', 'incomingCall', 'ringOutcome'].includes(name))
			this.log.push(`${me}:${name}`);
		if (other && this.strangers.has(this.#pair(me, other))) {
			if (name === 'endCall') return null;
			throw new Refused(404, 'Not friends');
		}
		const doc = this.calls.get(this.#pair(me, other));
		if (name === 'startCall') {
			if (this.#answer(me, other)) return { joined: true, inbox: other };
			if (this.#live(me, other)?.accepted) return { joined: true, inbox: other };
			const startedAt = Date.now();
			this.calls.set(this.#pair(me, other), {
				from: me,
				to: other,
				startedAt,
				expiresAt: startedAt + 45_000,
				id: ++this.count
			});
			return { joined: false, inbox: other };
		}
		if (name === 'acceptCall') {
			if (!this.#answer(me, other)) throw new Refused(404, 'That call has ended');
			return { inbox: other };
		}
		if (name === 'endCall') {
			const d = this.#live(me, other);
			if (!d) return null;
			d.ended = d.to === me && !d.accepted ? 'declined' : 'ended';
			d.expiresAt = Date.now() + 10_000;
			return { inbox: other };
		}
		if (name === 'callState') {
			if (!doc || doc.expiresAt <= Date.now()) return null satisfies CallState;
			return doc.ended ?? (doc.accepted ? 'accepted' : 'ringing');
		}
		if (name === 'incomingCall') {
			const d = [...this.calls.values()]
				.filter((d) => d.to === me && !d.accepted && !d.ended && d.expiresAt > Date.now())
				.sort((a, b) => b.startedAt - a.startedAt)[0];
			const ring = d && {
				username: d.from,
				name: d.from.toUpperCase(),
				image: null,
				startedAt: d.startedAt
			};
			return { inbox: me, ring: ring ?? null };
		}
		if (name === 'ringOutcome') {
			if (doc?.startedAt !== (arg as { startedAt: number }).startedAt) return null;
			if (doc.accepted || doc.ended === 'declined') return null;
			return doc.ended === 'ended' || doc.expiresAt <= Date.now() ? 'missed' : null;
		}
		if (name === 'callTicket') {
			const d = this.#live(me, other);
			if (!d?.accepted) throw new Refused(404, 'That call has ended');
			return { code: `dm-${d.id}`, onlyUser: other, me: { name: me }, ticket: {} };
		}
		throw new Error(name);
	}
}

let server: Server;
let phones: Phone[];

class FakeRoom implements CallRoom {
	inVoice = false;
	muted = false;
	closed = false;
	speaking: Record<string, boolean> = {};
	voiceList: { muted: boolean; speaking: boolean }[] = [];
	listeners = new Set<() => void>();
	constructor(
		readonly phone: Phone,
		readonly code: string,
		readonly friend: string
	) {}
	subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn));
	async joinVoice() {
		if (this.phone.micBroken) throw new Error("Couldn't start the microphone.");
		if (this.closed) return;
		this.inVoice = true;
		meet();
	}
	toggleMute() {
		this.muted = !this.muted;
	}
	close() {
		this.closed = true;
		this.inVoice = false;
		meet();
	}
}
/** Who hears whom, right now. */
function meet() {
	const rooms = phones.map((p) => p.room).filter((r) => r && !r.closed) as FakeRoom[];
	for (const r of rooms) {
		const others = rooms.filter(
			(o) => o !== r && o.code === r.code && o.phone.user === r.friend && o.inVoice
		);
		const list = r.phone.online ? others.filter((o) => o.phone.online) : [];
		if (list.length === r.voiceList.length) continue;
		r.voiceList = list.map(() => ({ muted: false, speaking: false }));
		r.listeners.forEach((fn) => fn());
	}
}

class Phone {
	online = true;
	visible = true;
	/** One way. */
	lag = 50;
	lags: Record<string, number> = {};
	micAnswer: Mic | Promise<Mic> = 'granted';
	micBroken = false;
	systemRing: string | null = null;
	room: FakeRoom | undefined;
	pokes = true;
	listening: string | null = null;
	held = false;
	log: string[] = [];
	sounds: string[] = [];
	service: string | null = null;
	readonly engine: CallEngine;

	constructor(readonly user: string) {
		phones.push(this);
		const send = async (name: string, arg: unknown) => {
			const down = () => {
				if (!this.online) throw new Refused(0, "Can't reach Burble. Check your connection.");
			};
			const lag = this.lags[name] ?? this.lag;
			down();
			await wait(lag);
			down();
			const answer = server.run(this.user, name, arg);
			await wait(lag);
			down();
			return answer;
		};
		this.engine = new CallEngine({
			api: send as CallDeps['api'],
			peerId: user,
			room: (data) => (this.room = new FakeRoom(this, data.code, data.onlyUser)),
			mic: async () => this.micAnswer,
			inbox: {
				connected: false,
				listen: (t) => (this.listening = t),
				hold: (on) => (this.held = on),
				poke: (to) => {
					if (!to || !this.online || !this.listening) return;
					for (const p of phones)
						if (p !== this && p.listening === to && p.online && p.pokes && (p.visible || p.held))
							setTimeout(() => p.engine.poked(), 30);
				}
			},
			audio: async (s) => {
				await wait(5);
				this.service = s && `${s.kind}:${s.title}${s.muted ? ':muted' : ''}`;
				this.log.push(`service ${this.service}`);
			},
			setSpeaker: (on) => this.log.push(`speaker ${on}`),
			endRing: (u) => {
				this.log.push(`endRing ${u}`);
				if (this.systemRing === u) this.systemRing = null;
			},
			ringShown: (u) => this.systemRing === u,
			play: (s) => void this.log.push(`play ${s}`),
			ring: (kind) => {
				this.sounds.push(kind);
				return () => void this.sounds.splice(this.sounds.indexOf(kind), 1);
			},
			visible: () => this.visible,
			lookup: () => undefined,
			tell: (m) => this.log.push(`tell ${m}`),
			missed: (r) => this.log.push(`missed ${r.username}`)
		});
	}
	get view() {
		return this.engine.view;
	}
	get status() {
		return this.view.status;
	}
	on() {
		this.engine.turnOn();
		return this;
	}
	show(visible: boolean) {
		this.visible = visible;
		this.engine.visibility();
	}
	net(online: boolean) {
		this.online = online;
		meet();
	}
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const settle = async () => {
	for (let i = 0; i < 40; i++) await Promise.resolve();
};
/** Lets time pass, in small steps so that answers and timers interleave as they would. */
async function pass(ms: number) {
	await settle();
	for (let t = 0; t < ms; t += 10) {
		jest.advanceTimersByTime(10);
		await settle();
	}
}
/** Nothing is left running: no room, service, sound or socket held. */
function idle(...list: Phone[]) {
	for (const p of list) {
		expect(p.service).toBeNull();
		expect(p.sounds).toEqual([]);
		expect(p.room?.closed ?? true).toBe(true);
		expect(p.held).toBe(false);
		expect(p.view.active).toBe(false);
	}
}

let a: Phone, b: Phone;
beforeEach(async () => {
	jest.useFakeTimers({ now: 1_800_000_000_000 });
	server = new Server();
	phones = [];
	a = new Phone('ann').on();
	b = new Phone('bob').on();
	await pass(300);
});
afterEach(async () => {
	await Promise.all(phones.map((p) => (p.engine.turnOff(), pass(50))));
	await pass(500);
	idle(...phones);
	jest.useRealTimers();
});
async function connect() {
	void a.engine.start('bob');
	await pass(500);
	void b.engine.accept('ann');
	await pass(1000);
	expect([a.status, b.status]).toEqual(['connected', 'connected']);
}

describe('a call', () => {
	test('ring, answer, talk, hang up', async () => {
		void a.engine.start('bob');
		await pass(500);
		expect(a.view).toMatchObject({ status: 'ringing', active: true, outgoing: true });
		expect(a.sounds).toEqual(['outgoing']);
		expect(a.service).toBe('call:@bob');
		expect(b.view.incoming).toMatchObject({ username: 'ann', name: 'ANN' });
		expect(b.sounds).toEqual(['incoming']);
		void b.engine.accept('ann');
		await pass(5);
		expect(b.sounds).toEqual([]);
		await pass(1000);
		expect(a.status).toBe('connected');
		expect(b.view).toMatchObject({ status: 'connected', incoming: null, friend: { name: 'ANN' } });
		expect(a.log.filter((l) => l === 'play join').length).toBe(1);
		await pass(65_000);
		expect(duration(Date.now() - a.view.connectedAt!)).toBe('1:05');
		void a.engine.hangup();
		await pass(500);
		expect([a.status, b.status]).toEqual(['ended', 'ended']);
		expect(b.view.reason).toBeNull();
		await pass(4000);
		expect([a.status, b.status]).toEqual(['idle', 'idle']);
		expect(b.log.some((l) => l.startsWith('missed'))).toBe(false);
	});

	test('without pokes, polling finds the same', async () => {
		a.pokes = b.pokes = false;
		void a.engine.start('bob');
		await pass(6000);
		expect(b.view.incoming?.username).toBe('ann');
		void b.engine.accept('ann');
		await pass(4500);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
	});

	test('declined', async () => {
		void a.engine.start('bob');
		await pass(500);
		void b.engine.decline('ann');
		await pass(1000);
		expect(a.status).toBe('declined');
		expect(b.view).toMatchObject({ status: 'idle', incoming: null });
		expect(b.log).toContain('endRing ann');
		await pass(5000);
		expect(b.log).not.toContain('missed ann');
	});

	test('no answer: both sides, and "missed" once', async () => {
		void a.engine.start('bob');
		await pass(49_000);
		expect(['noanswer', 'idle']).toContain(a.status);
		expect(b.view.incoming).toBeNull();
		expect(b.sounds).toEqual([]);
		expect(b.log.filter((l) => l === 'missed ann')).toEqual(['missed ann']);
	});

	test('cancelled: missed', async () => {
		void a.engine.start('bob');
		await pass(1000);
		void a.engine.hangup();
		await pass(1000);
		expect(b.view.incoming).toBeNull();
		expect(b.log).toContain('missed ann');
	});

	test('mute, speaker and the notification', async () => {
		await connect();
		a.engine.toggleMute();
		await pass(50);
		expect(a.view.muted).toBe(true);
		expect(a.service).toBe('call:@bob:muted');
		a.engine.systemMute(false);
		await pass(50);
		expect(a.view.muted).toBe(false);
		expect(a.service).toBe('call:@bob');
		a.engine.setSpeaker(true);
		expect(a.view.speaker).toBe(true);
		a.engine.systemHangup();
		await pass(500);
		expect(b.status).toBe('ended');
		expect(a.view.speaker).toBe(false);
	});
});

describe('at the same time', () => {
	test('both ring each other', async () => {
		void a.engine.start('bob');
		void b.engine.start('ann');
		await pass(1500);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		expect([a.view.incoming, b.view.incoming]).toEqual([null, null]);
	});

	test('both ring each other, one of them slow and still at the microphone question', async () => {
		let allow!: (m: Mic) => void;
		b.micAnswer = new Promise((r) => (allow = r));
		void b.engine.start('ann');
		await pass(100);
		void a.engine.start('bob');
		await pass(3000);
		expect(b.view).toMatchObject({ status: 'ringing', incoming: null });
		allow('granted');
		await pass(1500);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
	});

	test('cancelled while the friend answers', async () => {
		for (const lead of [0, 40, 60, 110, 200]) {
			void a.engine.start('bob');
			await pass(500);
			void b.engine.accept('ann');
			await pass(lead);
			void a.engine.hangup();
			await pass(2500);
			expect(a.view.active).toBe(false);
			expect(b.view.active).toBe(false);
			expect(server.run('ann', 'callState', 'bob')).not.toBe('accepted');
			await pass(8000);
		}
	});

	test('hanging up before the server has the ring: it never rings on', async () => {
		a.lags = { startCall: 800, endCall: 10 };
		void a.engine.start('bob');
		await pass(100);
		void a.engine.hangup();
		await pass(8000);
		expect(server.log).toEqual(['ann:startCall', 'ann:endCall']);
		expect(b.view.incoming).toBeNull();
		expect(server.run('ann', 'callState', 'bob')).not.toBe('ringing');
	});

	test('hanging up and calling again at once', async () => {
		void a.engine.start('bob');
		await pass(60);
		void a.engine.hangup();
		void a.engine.start('bob');
		await pass(3000);
		expect(server.log.slice(0, 3)).toEqual(['ann:startCall', 'ann:endCall', 'ann:startCall']);
		expect(a.status).toBe('ringing');
		expect(a.service).toBe('call:@bob');
		expect(a.held).toBe(true);
		expect(b.view.incoming?.username).toBe('ann');
	});

	test('answered on my other phone: no "missed", and a late tap here ends nothing', async () => {
		const b2 = new Phone('bob').on();
		await pass(200);
		void a.engine.start('bob');
		await pass(500);
		expect(b2.view.incoming).not.toBeNull();
		b2.pokes = false;
		void b.engine.accept('ann');
		await pass(300);
		void b2.engine.accept('ann');
		await pass(1000);
		expect(b2.view).toMatchObject({ status: 'failed', reason: 'That call has ended' });
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		await pass(5000);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		expect(b2.log.some((l) => l.startsWith('missed'))).toBe(false);
	});

	test('answered on my other phone: the ring here stops', async () => {
		const b2 = new Phone('bob').on();
		await pass(200);
		void a.engine.start('bob');
		await pass(500);
		void b.engine.accept('ann');
		await pass(2500);
		expect(b2.view.incoming).toBeNull();
		expect(b2.sounds).toEqual([]);
		expect(b2.log).toContain('endRing ann');
		expect(b2.log).not.toContain('missed ann');
	});
});

test("a hang-up that gets no answer doesn't hold up the next call", async () => {
	await connect();
	a.lags = { endCall: 15_000 };
	void a.engine.hangup();
	await pass(100);
	const c = new Phone('cat').on();
	void a.engine.start('cat');
	await pass(5000);
	expect(c.view.incoming?.username).toBe('ann');
	a.lags = {};
	await pass(30_000);
});

describe('one call at a time', () => {
	test('starting a second one is refused; answering one ends the first', async () => {
		const c = new Phone('cat').on();
		await connect();
		void a.engine.start('cat');
		expect(a.log).toContain('tell Hang up your current call first');
		void c.engine.start('ann');
		await pass(16_000);
		expect(a.view).toMatchObject({ status: 'connected', incoming: { username: 'cat' } });
		expect(a.sounds).toEqual([]); // a soft pop instead
		expect(a.log).toContain('play message');
		void a.engine.accept('cat');
		await pass(1500);
		expect(a.view).toMatchObject({ status: 'connected', friend: { username: 'cat' } });
		expect(c.status).toBe('connected');
		expect(b.view.active).toBe(false);
		expect(a.service).toBe('call:CAT');
		expect(a.held).toBe(true);
	});

	test('a second ring sounds as usual once the call is over', async () => {
		const c = new Phone('cat').on();
		await connect();
		void c.engine.start('ann');
		await pass(6000);
		void a.engine.hangup();
		await pass(100);
		expect(a.sounds).toEqual(['incoming']);
	});

	test('room voice and calls', async () => {
		let left = 0;
		const voice = (title: string) => ({
			title,
			url: '/room/X',
			leave: () => void left++,
			setMuted: () => {}
		});
		const first = await Promise.all([a.engine.startRoomVoice(voice('X')), pass(50)]);
		expect(a.service).toBe('room:X');
		void a.engine.start('bob');
		await pass(500);
		expect(left).toBe(1);
		expect(a.service).toBe('call:@bob');
		first[0].stop(); // late: the call's service stays
		await pass(50);
		expect(a.service).toBe('call:@bob');
		await expect(a.engine.startRoomVoice(voice('Y'))).rejects.toThrow('Hang up');
		void a.engine.hangup();
		await pass(500);
		const [again] = await Promise.all([a.engine.startRoomVoice(voice('Z')), pass(50)]);
		expect(a.service).toBe('room:Z');
		a.engine.systemHangup();
		await pass(50);
		expect([left, a.service]).toEqual([2, null]);
		again.stop();
	});
});

describe('microphone', () => {
	test('refused before ringing: the friend hears nothing', async () => {
		a.micAnswer = 'blocked';
		void a.engine.start('bob');
		await pass(20_000);
		expect(a.view).toMatchObject({ status: 'failed', reason: NO_MIC, settings: true });
		expect(server.log).toEqual([]);
		a.engine.dismiss();
		expect(a.status).toBe('idle');
		a.micAnswer = 'denied';
		void a.engine.start('bob');
		await pass(50);
		expect(a.view).toMatchObject({ status: 'failed', settings: false });
	});

	test('refused when answering: declined', async () => {
		b.micAnswer = 'denied';
		void a.engine.start('bob');
		await pass(500);
		void b.engine.accept('ann');
		await pass(1000);
		expect(b.status).toBe('failed');
		expect(a.status).toBe('declined');
		expect(b.view.incoming).toBeNull();
	});

	test('hanging up during the question', async () => {
		let allow!: (m: Mic) => void;
		a.micAnswer = new Promise((r) => (allow = r));
		void a.engine.start('bob');
		await pass(500);
		expect(a.sounds).toEqual([]);
		void a.engine.hangup();
		allow('granted');
		await pass(2000);
		expect(server.log).toEqual([]);
		idle(a);
	});

	test('the ring ends during the question', async () => {
		let allow!: (m: Mic) => void;
		b.micAnswer = new Promise((r) => (allow = r));
		void a.engine.start('bob');
		await pass(500);
		void b.engine.accept('ann');
		await pass(500);
		void a.engine.hangup();
		await pass(500);
		allow('granted');
		await pass(1000);
		expect(b.view).toMatchObject({ status: 'failed', reason: 'That call has ended' });
	});

	test("it's allowed but doesn't start", async () => {
		b.micBroken = true;
		void a.engine.start('bob');
		await pass(500);
		void b.engine.accept('ann');
		await pass(1000);
		expect(b.view.reason).toBe("Couldn't start the microphone.");
		expect(a.view.active).toBe(false);
	});
});

describe('network', () => {
	test('a short drop: reconnecting, same call, same timer', async () => {
		await connect();
		const since = a.view.connectedAt;
		b.net(false);
		await pass(200);
		expect([a.status, b.status]).toEqual(['connected', 'reconnecting']);
		await pass(2300);
		expect([a.status, b.status]).toEqual(['reconnecting', 'reconnecting']);
		expect(b.status).toBe('reconnecting');
		await pass(13_000);
		b.net(true);
		await pass(200);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		expect(a.view.connectedAt).toBe(since);
		expect(a.log.filter((l) => l === 'play join').length).toBe(1);
		await pass(30_000);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		b.net(false); // each drop has its own time
		await pass(15_000);
		b.net(true);
		await pass(200);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
	});

	test('a long drop ends it on both sides', async () => {
		await connect();
		b.net(false);
		await pass(22_000);
		expect(a.view).toMatchObject({ status: 'ended', reason: 'Connection lost' });
		expect(b.view).toMatchObject({ status: 'ended', reason: 'Connection lost' });
		b.net(true);
		await pass(1000);
		expect(server.run('ann', 'callState', 'bob')).not.toBe('accepted');
	});

	test('hanging up shows no "reconnecting"', async () => {
		await connect();
		const seen: string[] = [];
		b.engine.subscribe(() => seen.push(b.status));
		void a.engine.hangup();
		await pass(1000);
		expect(seen).not.toContain('reconnecting');
		expect(b.status).toBe('ended');
	});

	test('no network when starting, answering, connecting', async () => {
		a.net(false);
		void a.engine.start('bob');
		await pass(100);
		expect(a.view).toMatchObject({ status: 'failed', reason: expect.stringContaining('reach') });
		a.net(true);
		await pass(1000);
		void a.engine.start('bob');
		await pass(500);
		b.lags = { callTicket: 200 };
		void b.engine.accept('ann');
		await pass(200);
		b.net(false);
		await pass(5000);
		expect(b.status).toBe('connecting');
		b.net(true);
		await pass(2500);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
	});

	test('answered, but never heard', async () => {
		void a.engine.start('bob');
		await pass(500);
		server.run('bob', 'acceptCall', 'ann'); // a phone that dies right then
		await pass(4000);
		expect(a.status).toBe('connecting');
		await pass(31_000);
		expect(a.view).toMatchObject({ status: 'failed', reason: "Couldn't connect" });
	});

	test('offline while it rings: the ring runs out by itself and stays gone', async () => {
		void a.engine.start('bob');
		await pass(500);
		b.net(false);
		await pass(46_000);
		expect(b.view.incoming).toBeNull();
		expect(b.sounds).toEqual([]);
	});

	test('a failed decline lets the ring come back', async () => {
		void a.engine.start('bob');
		await pass(500);
		b.net(false);
		void b.engine.decline('ann');
		await pass(500);
		expect(b.view.incoming).toBeNull();
		b.net(true);
		await pass(6000);
		expect(b.view.incoming?.username).toBe('ann');
	});
});

describe('hidden and opened by a notification', () => {
	test('locked while ringing out: the answer still connects', async () => {
		void a.engine.start('bob');
		await pass(500);
		a.show(false);
		expect(a.held).toBe(true);
		await pass(3000);
		void b.engine.accept('ann');
		await pass(1000);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		await pass(60_000);
		expect(a.status).toBe('connected');
	});

	test('locked while being rung: silent here; back in time it rings, too late it is gone', async () => {
		void a.engine.start('bob');
		await pass(500);
		b.show(false);
		expect(b.sounds).toEqual([]);
		await pass(10_000);
		b.show(true);
		expect(b.sounds).toEqual([]); // not before the server says that it still rings
		await pass(200);
		expect(b.sounds).toEqual(['incoming']);
		b.show(false);
		await pass(60_000);
		b.sounds.push = () => {
			throw new Error('rang after the end');
		};
		b.show(true);
		expect(b.view.incoming).toBeNull();
		await pass(3000);
	});

	test('timers frozen while hidden: deadlines are caught up on return', async () => {
		await connect();
		b.net(false);
		await pass(300);
		jest.setSystemTime(Date.now() + 60_000); // no timer ran
		a.engine.visibility();
		await pass(200);
		expect(a.status).toBe('ended');
	});

	test("the phone's own ring is up: no second ringtone, until it goes", async () => {
		b.systemRing = 'ann';
		void a.engine.start('bob');
		await pass(500);
		expect(b.view.incoming).not.toBeNull();
		expect(b.sounds).toEqual([]);
		b.systemRing = null;
		await pass(1100);
		expect(b.sounds).toEqual(['incoming']);
	});

	test('answered from the notification before the poll knows', async () => {
		b.pokes = false;
		void a.engine.start('bob');
		await pass(300);
		b.systemRing = 'ann';
		b.engine.answer('ann');
		b.engine.answer('ann'); // tapped twice
		await pass(1000);
		expect([a.status, b.status]).toEqual(['connected', 'connected']);
		expect(b.systemRing).toBeNull();
		expect(b.view.incoming).toBeNull();
		void b.engine.hangup();
		await pass(50);
		expect(b.sounds).toEqual([]); // no blip from a ring heard of late
		await pass(3000);
		expect(b.view.incoming).toBeNull();
	});

	test('answered on the system screen: that ring turns into the call', async () => {
		void a.engine.start('bob');
		await pass(300);
		b.engine.answer('ann', true);
		await pass(1000);
		expect(b.status).toBe('connected');
		expect(b.log).not.toContain('endRing ann');
	});

	test('answered on the system screen without a microphone: that screen goes too', async () => {
		b.micAnswer = 'denied';
		void a.engine.start('bob');
		await pass(300);
		b.systemRing = 'ann';
		b.engine.answer('ann', true);
		await pass(1000);
		expect([a.status, b.status]).toEqual(['declined', 'failed']);
		expect(b.systemRing).toBeNull();
	});

	test('answered before the app has signed in; an old tap does nothing', async () => {
		const cold = new Phone('cat');
		void a.engine.start('cat');
		await pass(300);
		cold.engine.answer('ann');
		await pass(2000);
		cold.on();
		await pass(1000);
		expect([a.status, cold.status]).toEqual(['connected', 'connected']);
		const late = new Phone('dan');
		late.engine.answer('ann');
		await pass(50_000);
		late.on();
		await pass(500);
		expect(late.status).toBe('idle');
	});

	test('answering a ring that is over', async () => {
		void a.engine.start('bob');
		await pass(300);
		void a.engine.hangup();
		await pass(300);
		b.engine.answer('ann');
		await pass(500);
		expect(b.view).toMatchObject({ status: 'failed', reason: 'That call has ended' });
		await pass(7000);
		expect(b.status).toBe('idle');
	});

	test('declined on the system screen', async () => {
		void a.engine.start('bob');
		await pass(500);
		server.run('bob', 'endCall', 'ann'); // by native code
		b.engine.systemDecline('ann');
		expect(b.view.incoming).toBeNull();
		await pass(3500);
		expect(a.status).toBe('declined');
		expect(b.log).not.toContain('missed ann');
	});

	test('a poll from before the decline does not bring the ring back', async () => {
		void a.engine.start('bob');
		await pass(500);
		b.lags = { incomingCall: 400, endCall: 1500 };
		b.engine.poked();
		await pass(500);
		void b.engine.decline('ann');
		await pass(600);
		expect(b.view.incoming).toBeNull();
		expect(b.sounds).toEqual([]);
	});
});

describe('leaving', () => {
	test('signing out during a call ends it for both, and nothing leaks into the next account', async () => {
		await connect();
		const done = a.engine.turnOff();
		await pass(300);
		await done;
		expect(b.view.active).toBe(false);
		idle(a);
		expect(a.status).toBe('idle');
		expect(a.listening).toBeNull();
		await pass(5000);
		a.on();
		await pass(300);
		expect(a.listening).toBe('ann');
	});

	test('signing out while being rung, then in again at once', async () => {
		void a.engine.start('bob');
		await pass(500);
		void b.engine.turnOff();
		expect(b.view.incoming).toBeNull();
		expect(b.sounds).toEqual([]);
		b.on();
		await pass(500);
		expect(b.listening).toBe('bob');
		expect(b.view.incoming?.username).toBe('ann');
	});

	test('unfriended in the middle', async () => {
		await connect();
		server.strangers.add('ann+bob');
		await pass(4000);
		expect([a.view.active, b.view.active]).toEqual([false, false]);
	});
});
