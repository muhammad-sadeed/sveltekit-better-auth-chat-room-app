import { Binary } from 'mongodb';
import { db } from './mongo.ts';

export const MAX_AVATAR = 200 * 1024;
export type AvatarType = 'image/webp' | 'image/png' | 'image/jpeg';

export const avatars = db.collection<{
	_id: string; // user id
	data: Binary;
	type: AvatarType;
	updatedAt: Date;
}>('avatars');
