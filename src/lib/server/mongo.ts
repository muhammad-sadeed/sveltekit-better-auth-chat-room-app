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

export const db = client.db('myapp');
