// Must be the first import: trystero makes its relay signing key while it loads.
import { install } from 'react-native-quick-crypto';

install();

// trystero sees `window` and takes this for a browser; React Native has no window events.
const g = globalThis as Record<string, unknown>;
g.addEventListener ??= () => {};
g.removeEventListener ??= () => {};
g.Event ??= class {
	constructor(public type: string) {}
};
