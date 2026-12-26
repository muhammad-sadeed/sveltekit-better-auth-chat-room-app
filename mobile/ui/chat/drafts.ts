import { onLeave } from '~/lib/session.tsx';

/** Unsent text per chat. A Map: `constructor` is a valid username. */
export const drafts = new Map<string, string>();
onLeave(() => drafts.clear());
