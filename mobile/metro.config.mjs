import { getDefaultConfig } from 'expo/metro-config';
import path from 'node:path';

const config = getDefaultConfig(import.meta.dirname);
// The website's pure chat code is imported, not copied.
config.watchFolders = [path.resolve(import.meta.dirname, '../src/lib/chat')];
export default config;
