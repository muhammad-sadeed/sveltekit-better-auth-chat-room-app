import { useSyncExternalStore } from 'react';
import type { Room } from '~/lib/room.ts';

const never = () => () => {};

/**
 * One value of the room; renders again only when it changes. `get` must return the same value until
 * then: a field, or `version` for what getters make.
 */
export const useRoomValue = <T>(room: Room | null, get: () => T) =>
	useSyncExternalStore(room?.subscribe ?? never, get);
