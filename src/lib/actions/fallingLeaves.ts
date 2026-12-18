import type { Action } from 'svelte/action';
import type { FallingLeaves, FallingLeavesOptions } from 'falling-leaves';

/** Fills `node` with falling leaves. Loaded lazily so the canvas code never runs on the server. */
export const fallingLeaves: Action<
	HTMLElement,
	Omit<FallingLeavesOptions, 'container'> | undefined
> = (node, options) => {
	let instance: FallingLeaves | undefined;
	let destroyed = false;

	import('falling-leaves')
		.then(({ FallingLeaves }) => {
			// The node may unmount before the chunk arrives.
			if (!destroyed) instance = new FallingLeaves({ ...options, container: node });
		})
		.catch((err) => console.error('Failed to load falling-leaves:', err));

	return {
		update(next) {
			if (next) instance?.update(next);
		},
		destroy() {
			destroyed = true;
			instance?.destroy();
		}
	};
};
