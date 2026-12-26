import {
	AppleAuthenticationScope,
	formatFullName,
	signInAsync,
	type AppleAuthenticationCredential
} from 'expo-apple-authentication';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { Api } from './types.ts';

/**
 * Apple tells the name once, ever: kept on the phone and sent every time, or a failed first try would
 * lose it. An existing account ignores it.
 */
const NAME = 'apple-name';

async function nameOf({ user, fullName }: AppleAuthenticationCredential) {
	const name = fullName && formatFullName(fullName).trim();
	if (name) {
		await SecureStore.setItemAsync(NAME, JSON.stringify({ user, name })).catch(() => {});
		return name;
	}
	const kept = await SecureStore.getItemAsync(NAME).catch(() => null);
	const last: { user: string; name: string } | null = kept && JSON.parse(kept);
	return last?.user === user ? last.name : undefined; // not another Apple Account's
}

/** Apple's sheet → what `signInWithApple` takes. null: cancelled. iPhone only. */
export async function askApple(): Promise<Api['signInWithApple'][0] | null> {
	const nonce = randomUUID(); // a new one and a new token each time: the server takes them once
	let answer: AppleAuthenticationCredential;
	try {
		answer = await signInAsync({
			requestedScopes: [AppleAuthenticationScope.FULL_NAME, AppleAuthenticationScope.EMAIL],
			// Apple puts this in the token; our server hashes `nonce` (as hex) and compares.
			nonce: await digestStringAsync(CryptoDigestAlgorithm.SHA256, nonce)
		});
	} catch (e) {
		if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
		throw new Error("Sign in with Apple didn't work", { cause: e });
	}
	const { identityToken: idToken, authorizationCode: code } = answer;
	if (!idToken || !code) throw new Error("Sign in with Apple didn't work");
	return { idToken, nonce, code, name: await nameOf(answer) };
}
