import { Platform } from 'react-native';

/** Before opening a sheet from another one: an iPhone can't show a modal while one is closing. */
export const later = (fn: () => void) => void setTimeout(fn, Platform.OS === 'ios' ? 350 : 0);
