import { browser } from '$app/env';

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- only read once, `day` is the state
const midnight = () => new Date().setHours(0, 0, 0, 0);
let day = $state(midnight());
if (browser) setInterval(() => (day = midnight()), 60_000);

/** A moment in the current local day; reactive, so "Today" becomes "Yesterday" in an open chat. */
export const today = () => (browser ? day : Date.now());
