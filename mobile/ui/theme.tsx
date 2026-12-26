import * as SecureStore from 'expo-secure-store';
import {
	createContext,
	use,
	useCallback,
	useLayoutEffect,
	useMemo,
	useState,
	type ReactNode
} from 'react';
import { Appearance as Phone, Platform, useColorScheme } from 'react-native';

// The website's colors (src/routes/layout.css), as hex: React Native has no oklch.
const light = {
	background: '#ffffff',
	foreground: '#0a0a0a',
	card: '#ffffff',
	primary: '#171717',
	onPrimary: '#fafafa',
	muted: '#f5f5f5',
	mutedText: '#737373',
	destructive: '#e7000b',
	border: '#e5e5e5',
	input: '#e5e5e5',
	ring: '#a1a1a1',
	online: '#10b981',
	/** Mentions and answers to me. */
	mention: '#059669',
	press: 'rgba(10,10,10,0.06)',
	pattern: 'rgba(10,10,10,0.045)',
	scrim: 'rgba(0,0,0,0.4)'
};
const dark: typeof light = {
	background: '#0a0a0a',
	foreground: '#fafafa',
	card: '#171717',
	primary: '#e5e5e5',
	onPrimary: '#171717',
	muted: '#262626',
	mutedText: '#a1a1a1',
	destructive: '#ff6467',
	border: '#232323',
	input: '#2f2f2f',
	ring: '#737373',
	online: '#10b981',
	mention: '#34d399',
	press: 'rgba(250,250,250,0.08)',
	pattern: 'rgba(250,250,250,0.06)',
	scrim: 'rgba(0,0,0,0.6)'
};
export type Colors = typeof light;

/** 4 px grid. */
export const space = (n: number) => n * 4;
export const radius = { sm: 8, md: 10, lg: 14, xl: 18, bubble: 18, full: 999 };
export const font = {
	regular: 'Figtree_400Regular',
	medium: 'Figtree_500Medium',
	semibold: 'Figtree_600SemiBold'
};

export type Appearance = 'system' | 'light' | 'dark';
const KEY = 'appearance';
const Context = createContext<{
	c: Colors;
	dark: boolean;
	appearance: Appearance;
	setAppearance: (a: Appearance) => void;
} | null>(null);

/** `c`: the colors. Styles that use them are written inline. */
export const useTheme = () => use(Context)!;

export function ThemeProvider({ children }: { children: ReactNode }) {
	const system = useColorScheme();
	const [appearance, set] = useState(() => (SecureStore.getItem(KEY) as Appearance) || 'system');
	const setAppearance = useCallback((a: Appearance) => {
		set(a);
		SecureStore.setItem(KEY, a);
	}, []);
	// What iOS draws itself (tab bar, keyboard, alerts) follows the choice made in the app.
	useLayoutEffect(() => {
		if (Platform.OS === 'ios')
			Phone.setColorScheme(appearance === 'system' ? 'unspecified' : appearance);
	}, [appearance]);
	const isDark = (appearance === 'system' ? system : appearance) === 'dark';
	const value = useMemo(
		() => ({ c: isDark ? dark : light, dark: isDark, appearance, setAppearance }),
		[isDark, appearance, setAppearance]
	);
	return <Context value={value}>{children}</Context>;
}
