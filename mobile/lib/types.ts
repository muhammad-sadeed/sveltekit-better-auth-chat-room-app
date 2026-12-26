// What the app API answers (src/lib/server/app-api.ts). Written by hand: the server's own types live in
// files that can't be loaded here. A change there must be made here too.
import type { DmMessage, DmPage, DmThread } from '#src/chat/dm.ts';
import type { Reaction, Ticket } from '#src/chat/protocol.ts';

export type Me = {
	id: string;
	email: string;
	name: string;
	image: string | null;
	username: string | null;
	emailVerified: boolean;
};
export type SignedIn = { token: string };
export type ToVerify = { verify: true; pending: string };

export type Friend = {
	/** Only a friend's (null for requests). */
	id: string | null;
	username: string;
	name: string;
	image: string | null;
	unread: number;
	online: boolean;
	ringing: boolean;
	last: { text: string; mine: boolean; ts: number; deleted?: true } | null;
};
export type Friends = { friends: Friend[]; incoming: Friend[]; outgoing: Friend[] };

export type Thread = DmThread & {
	friend: {
		username: string;
		name: string;
		image: string | null;
		online: boolean;
		lastSeen: number | null;
	};
	readPoke: { inbox: string; at: number } | null;
	seenUpTo: number;
	call: { incoming: boolean; startedAt: number } | null;
};

/** What joining a P2P room takes, a chat room's or a call's. */
export type RoomAccess = {
	code: string;
	roomKey: string;
	iceServers: RTCIceServer[];
	ticketKey: JsonWebKey;
	ticket: Ticket;
};
export type RoomData = RoomAccess & {
	me: { id: string; name: string };
	blocked: { id: string; username: string }[];
};
export type CallData = RoomAccess & { me: { name: string }; onlyUser: string };
export type Ring = { username: string; name: string; image: string | null; startedAt: number };
export type CallState = 'ringing' | 'accepted' | 'declined' | 'ended' | null;

export type Device = {
	id: string;
	name: string;
	current: boolean;
	signedIn: number;
	active: number;
};
export type Security = {
	hasPassword: boolean;
	isAdmin: boolean;
	canDelete: boolean;
	devices: Device[];
};
export type Person = { id: string; username: string | null; name: string };
export type Reason = 'spam' | 'harassment' | 'impersonation' | 'inappropriate' | 'other';
type Inbox = { inbox: string | null };

/** name: [argument, answer]. */
export type Api = {
	signIn: [{ email: string; password: string }, SignedIn | ToVerify];
	signUp: [{ name: string; email: string; password: string }, ToVerify];
	verifyEmail: [{ email: string; otp: string; pending: string }, SignedIn];
	resendCode: [{ email: string }, { ok: boolean }];
	requestReset: [{ email: string }, { ok: boolean }];
	signInWithGoogle: [{ idToken: string }, SignedIn];
	signInWithApple: [{ idToken: string; nonce: string; code: string; name?: string }, SignedIn];
	signOut: [void, null];
	appInfo: [void, { minVersion: string; latest: { version: string; url: string } | null }];
	me: [void, Me];
	setUsername: [{ username: string }, null];

	createRoom: [void, { code: string }];
	openRoom: [{ code: string; peerId: string }, RoomData];
	roomTicket: [{ code: string; peerId: string }, Ticket];
	/** False: the room is gone. */
	roomCheckIn: [{ code: string }, boolean];

	startCall: [string, Inbox & { joined: boolean }];
	acceptCall: [string, Inbox];
	endCall: [string, Inbox | null];
	callTicket: [{ username: string; peerId: string }, CallData];
	callState: [string, CallState];
	incomingCall: [void, { inbox: string; ring: Ring | null }];
	ringOutcome: [{ username: string; startedAt: number }, 'missed' | null];

	friends: [void, Friends];
	addFriend: [{ username: string }, unknown];
	respondFriend: [{ username: string; accept: boolean }, unknown];
	removeFriend: [string, unknown];
	recentlyEnded: [void, (Person & { at: number })[]];
	blockedPeople: [void, Person[]];
	blockUser: [{ username: string; id?: string; name?: string }, unknown];
	unblockUser: [string, unknown];

	dmThread: [string, Thread];
	dmOlder: [{ username: string; before: { ts: number; id: string } }, DmPage];
	sendDm: [
		{
			username: string;
			text?: string;
			re?: string;
			/** The same for every retry of one message: the server stores it once. */
			cid?: string;
			photo?: { data: string; w: number; h: number };
		},
		Inbox & { photo?: string }
	];
	reactDm: [{ username: string; id: string; emoji: Reaction; on: boolean }, Inbox];
	deleteDm: [{ username: string; id: string }, Inbox];
	heartbeat: [void, unknown];

	changeUsername: [{ username: string }, unknown];
	uploadAvatar: [{ data: string }, { image: string }];
	removeAvatar: [void, unknown];
	accountSecurity: [void, Security];
	changePassword: [{ current: string; password: string }, { othersOut: boolean }];
	signOutDevice: [string, unknown];
	signOutOthers: [void, unknown];
	deleteAccount: [{ username: string; password?: string }, null];

	reportBug: [{ details: string; page?: string }, unknown];
	reportUser: [
		{ username: string; id?: string; reason: Reason; details: string; messages?: boolean },
		unknown
	];
	reportMessage: [{ messageId: string; reason: Reason; details: string }, unknown];

	registerPhone: [
		{ token: string; key: string; ios?: { voip: string | null; sandbox: boolean } },
		null
	];
	unregisterPhone: [{ token: string }, null];
	/** Their address in the ntfy app, or null while it's off. Without `action` it only answers. */
	ntfy: [{ action?: 'on' | 'off' | 'test' }, string | null];
};
export type { DmMessage };
