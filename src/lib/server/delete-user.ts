import { ObjectId } from 'mongodb';
import { apple } from './apple.ts';
import { auth } from './auth.ts';
import { dropHandoffs } from './handoffs.ts';
import { client, db } from './mongo.ts';
import { forgetVerification } from './pending-verify.ts';
import { rooms } from './rooms.ts';
import { HOLD_DAYS, deleteSocial, profiles, usernameHolds } from './social.ts';

/**
 * Deletes an account and everything it owns (Settings and /admin). Kept: reports, the admin log, and
 * the username, which nobody can take for HOLD_DAYS. If it throws, the account itself is still whole:
 * the person can sign in, and deleting again finishes the job.
 */
export async function deleteUserFully(id: string) {
	const _id = new ObjectId(id);
	const user = await db.collection('user').findOne({ _id }, { projection: { email: 1 } });
	if (!user) return;
	const email = String(user.email);
	const data = () =>
		Promise.all([
			deleteSocial(id),
			rooms.deleteMany({ ownerId: id }),
			forgetVerification(email),
			dropHandoffs(id),
			// Password reset links and emailed codes.
			db.collection<{ identifier: string; value: string }>('verification').deleteMany({
				$or: [{ value: id }, { identifier: `email-verification-otp-${email}` }]
			})
		]);
	await data();
	const appleAccounts = await db
		.collection('account')
		.find({ userId: _id, providerId: 'apple', refreshToken: { $type: 'string' } })
		.toArray();
	// Sign-in methods, username and account in one step: any one of them missing locks the person out.
	await client.withSession((session) =>
		session.withTransaction(
			async () => {
				const until = new Date(Date.now() + HOLD_DAYS * 24 * 3600 * 1000);
				const held = { $set: { userId: 'deleted' } };
				await usernameHolds.updateMany({ userId: id }, held, { session });
				const profile = await profiles.findOneAndDelete({ _id: id }, { session });
				if (profile)
					await usernameHolds.updateOne(
						{ _id: profile.username },
						{ $set: { userId: 'deleted', until } },
						{ upsert: true, session }
					);
				await db.collection('account').deleteMany({ userId: _id }, { session });
				await db.collection('user').deleteOne({ _id }, { session });
			},
			{ readPreference: 'primary', timeoutMS: 15_000 } // the client's primaryPreferred isn't allowed here
		)
	);
	// Apple's rule: a deleted account ends the app's access to the Apple ID. A failure is only logged.
	if (appleAccounts.length && !apple) console.error('Sign in with Apple is off, not revoked:', id);
	await Promise.all(appleAccounts.map((a) => apple?.revoke(a.refreshToken)));
	// The account is gone, and its sessions with it (they need the user): a failure here is only logged.
	try {
		await (await auth.$context).internalAdapter.deleteUserSessions(id);
		await data(); // again: what arrived while the first round ran, e.g. a friend request
	} catch (e) {
		console.error('Account cleanup failed:', id, e);
	}
}
