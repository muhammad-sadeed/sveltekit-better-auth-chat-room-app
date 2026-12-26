import { getDefaultConfig } from 'expo/metro-config';
import path from 'node:path';

const root = import.meta.dirname;
const src = path.resolve(root, '../src/lib');
const config = getDefaultConfig(root);
// The website's pure code is imported (`#src/...`), not copied.
config.watchFolders = [src];
const { resolveRequest } = config.resolver;
config.resolver.resolveRequest = (context, name, platform) => {
	if (name.startsWith('#src/')) name = path.join(src, name.slice(5));
	else if (name.startsWith('~/')) name = path.join(root, name.slice(2));
	return (resolveRequest ?? context.resolveRequest)(context, name, platform);
};
export default config;
