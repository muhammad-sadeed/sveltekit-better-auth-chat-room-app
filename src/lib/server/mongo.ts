import { MongoClient, type Collection, type Document, type IndexDescription } from 'mongodb';
import { MONGODB_URI } from '$app/env/private';

const uri = MONGODB_URI;
// One client per process: survives Vite HMR in dev and warm serverless invocations in prod.
const globalMongo = globalThis as unknown as {
	_mongoClient?: MongoClient;
};

// Small pool: many serverless instances × default 100 would exhaust Atlas connection limits.
// Idle connections live 60 s, so a request after a short pause doesn't pay a new TLS + auth handshake
// (worst case 10 open per warm instance; Atlas M0 allows 500).
export const client = (globalMongo._mongoClient ??= new MongoClient(uri, {
	maxPoolSize: 10,
	maxIdleTimeMS: 60_000,
	serverSelectionTimeoutMS: 5_000,
	// Atlas M0 sometimes has no primary for a minute or two: keep serving reads from secondaries
	// (pages, sessions) meanwhile; only writes fail.
	readPreference: 'primaryPreferred'
}));

// A failed first connect (e.g. Atlas briefly unreachable) leaves a closed topology on the client and every
// later query throws "Topology is closed" until the instance dies. Reconnect (after the failed attempt's lock clears);
// a failure lands here again, so it retries every few seconds until Atlas is back.
if (!client.listenerCount('topologyClosed'))
	client.on('topologyClosed', () => setTimeout(() => client.connect().catch(() => {}), 1000));

export const db = client.db('myapp');

let indexQueue: Promise<unknown> = Promise.resolve();

/**
 * Idempotent index setup, run once per instance at import. Queued one collection at a time (one
 * `createIndexes` command each): firing them all at once made a cold instance's first request wait
 * behind ~16 commands for pool connections. Failures are logged; the returned promise rejects too.
 */
export function ensureIndexes<T extends Document>(coll: Collection<T>, specs: IndexDescription[]) {
	const done = indexQueue.then(() => coll.createIndexes(specs));
	indexQueue = done.catch((err) =>
		console.error(`Failed to create ${coll.collectionName} indexes:`, err)
	);
	return done;
}

export const DB_DOWN = 'The service is temporarily unavailable. Try again in a minute.';

/** Driver errors that mean "can't reach the database right now" (not a bug in our code). */
export function isDbDown(e: unknown) {
	return /^Mongo(ServerSelection|TopologyClosed|NotConnected|Network)/.test(
		(e as Error | undefined)?.name ?? ''
	);
}
