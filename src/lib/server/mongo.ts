import { MongoClient } from 'mongodb';
import { MONGODB_URI } from '$app/env/private';

const uri = MONGODB_URI;
// One client per process: survives Vite HMR in dev and warm serverless invocations in prod.
const globalMongo = globalThis as unknown as {
	_mongoClient?: MongoClient;
};

// Small pool: many serverless instances × default 100 would exhaust Atlas connection limits.
export const client = (globalMongo._mongoClient ??= new MongoClient(uri, {
	maxPoolSize: 10,
	maxIdleTimeMS: 10_000,
	serverSelectionTimeoutMS: 5_000
}));

// A failed first connect (e.g. Atlas briefly unreachable) leaves a closed topology on the client and every
// later query throws "Topology is closed" until the instance dies. Reconnect (after the failed attempt's lock clears);
// a failure lands here again, so it retries every few seconds until Atlas is back.
if (!client.listenerCount('topologyClosed'))
	client.on('topologyClosed', () => setTimeout(() => client.connect().catch(() => {}), 1000));

export const db = client.db('myapp');
