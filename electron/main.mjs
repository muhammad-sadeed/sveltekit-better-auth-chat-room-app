import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import electronUpdater from 'electron-updater';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { autoUpdater } = electronUpdater;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Dev mode is enabled by the `electron:dev` script (vite dev server is managed
// externally via concurrently/wait-on) and points at the local dev server.
const isDev = process.env.ELECTRON_DEV === '1';

const DEV_URL = 'http://localhost:5173';
// Production: the deployed web app IS the backend. The window loads it directly,
// so all /api/auth, remote-function and OAuth callback traffic hits the hosted
// SvelteKit server and no secrets are shipped inside the desktop bundle.
const PROD_URL =
	process.env.DESKTOP_APP_URL || 'https://sveltekit-better-auth-chat-room-app.vercel.app';

// How often to look for a newer shell in the background. Web changes ship
// instantly via Vercel; this only covers new Electron builds.
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** @type {BrowserWindow | null} */
let win = null;

/**
 * Mirrors `DesktopUpdateStatus` in src/app.d.ts — keep the two in sync.
 * @typedef {object} UpdateStatus
 * @property {'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'downloaded' | 'error'} state
 * @property {string} [version]
 * @property {string} [releaseDate]
 * @property {string} [releaseNotes]
 * @property {number} [percent]
 * @property {number} [transferred]
 * @property {number} [total]
 * @property {number} [bytesPerSecond]
 * @property {string} [message]
 */

/**
 * Latest updater state, cached so a renderer that mounts late (or reloads) can
 * ask for it instead of missing events fired before it subscribed.
 * @type {UpdateStatus}
 */
let updateStatus = { state: 'idle' };

/** True only while a user-requested download is running. */
let downloading = false;

/** Updaters only make sense for a packaged build with a configured feed. */
const canAutoUpdate = app.isPackaged && !isDev;

/**
 * @param {UpdateStatus} status
 */
function publishUpdateStatus(status) {
	updateStatus = status;
	if (win && !win.isDestroyed()) {
		win.webContents.send('update:status', status);
	}
}

/**
 * electron-updater gives `releaseNotes` as a string or an array of notes.
 * The bridge can only send structured-cloneable, simple values.
 * @param {string | import('electron-updater').ReleaseNoteInfo[] | null | undefined} notes
 */
function normalizeReleaseNotes(notes) {
	if (!notes) return undefined;
	if (typeof notes === 'string') return notes;
	return notes.map((note) => note.note ?? '').join('\n') || undefined;
}

function setupAutoUpdates() {
	if (!canAutoUpdate) return;

	// The user chooses when to download; the install itself still happens
	// automatically on quit if they dismiss the prompt.
	autoUpdater.autoDownload = false;
	autoUpdater.autoInstallOnAppQuit = true;

	autoUpdater.on('checking-for-update', () => publishUpdateStatus({ state: 'checking' }));

	autoUpdater.on('update-available', (info) => {
		publishUpdateStatus({
			state: 'available',
			version: info.version,
			releaseDate: info.releaseDate,
			releaseNotes: normalizeReleaseNotes(info.releaseNotes)
		});
	});

	autoUpdater.on('update-not-available', (info) => {
		publishUpdateStatus({ state: 'none', version: info.version });
	});

	autoUpdater.on('download-progress', (progress) => {
		publishUpdateStatus({
			state: 'downloading',
			percent: progress.percent,
			transferred: progress.transferred,
			total: progress.total,
			bytesPerSecond: progress.bytesPerSecond
		});
	});

	autoUpdater.on('update-downloaded', (info) => {
		downloading = false;
		publishUpdateStatus({ state: 'downloaded', version: info.version });
	});

	autoUpdater.on('error', (error) => {
		// Background check failures (offline, feed not published yet, unsigned
		// macOS build) are not actionable for the user. Only surface problems
		// with a download the user actually asked for.
		if (!downloading) {
			console.warn('[updater] background check failed:', error?.message ?? error);
			return;
		}
		downloading = false;
		publishUpdateStatus({
			state: 'error',
			message: error?.message ?? String(error)
		});
	});

	const check = () => {
		// Never interrupt an in-flight download: a check could emit
		// update-available again and reset the renderer's progress toast.
		if (downloading) return;
		autoUpdater.checkForUpdates().catch((error) => {
			console.warn('[updater] check failed:', error?.message ?? error);
		});
	};

	check();
	const timer = setInterval(check, UPDATE_CHECK_INTERVAL_MS);
	app.on('before-quit', () => clearInterval(timer));
}

// Desktop-only: "always on top" is driven from the renderer via the preload
// bridge. The web build never loads a preload, so it can't reach these handlers.
const APP_ORIGIN = new URL(isDev ? DEV_URL : PROD_URL).origin;

/** @param {string} url */
const originOf = (url) => {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
};

// The window can navigate to Google during OAuth; only our own pages may use the bridge.
/** @param {string} channel @param {(event: Electron.IpcMainInvokeEvent, ...args: any[]) => any} fn */
const handle = (channel, fn) =>
	ipcMain.handle(channel, (event, ...args) => {
		if (originOf(event.senderFrame?.url ?? '') !== APP_ORIGIN) throw new Error('Forbidden');
		return fn(event, ...args);
	});

/**
 * Keeps a window above everything, games included. The default 'floating' level loses to
 * borderless/fullscreen apps on Windows (clicking the game, then the chat, dropped the chat behind
 * it), so use the top level and re-assert it whenever focus moves.
 * @param {BrowserWindow} w @param {boolean} on
 */
function pinOnTop(w, on) {
	w.setAlwaysOnTop(on, 'screen-saver');
	if (on) w.moveTop();
}
/** @param {BrowserWindow} w */
function keepPinned(w) {
	const reassert = () => {
		if (!w.isDestroyed() && w.isAlwaysOnTop()) pinOnTop(w, true);
	};
	w.on('blur', reassert);
	w.on('focus', reassert);
	w.on('show', reassert);
}

handle('window:get-always-on-top', () => win?.isAlwaysOnTop() ?? false);
handle('window:set-always-on-top', (_event, value) => {
	if (win) pinOnTop(win, Boolean(value));
	return win?.isAlwaysOnTop() ?? false;
});

// Pop-out chat: a frameless, see-through, always-on-top window showing only the chat (a room or a DM).
// The main window hides meanwhile (for rooms it leaves the room, so we don't show up twice to peers).
const ROOM_CODE = /^[A-Z2-9]{6,10}$/;
const USERNAME = /^[a-z0-9_]{3,20}$/;
/** @type {BrowserWindow | null} */
let overlay = null;
let overlayCode = '';
/** Where the main window goes when the pop-out closes. */
let overlayReturn = '/';
// Messages handed between the two windows; kept in memory only, never written to disk.
/** @type {{ code: string; messages: unknown } | null} */
let handoff = null;

/** @param {string} page page shown in the pop-out @param {string} back page for the main window afterwards */
function openOverlay(page, back) {
	if (!win) return false;
	if (overlay) {
		overlay.show();
		overlay.focus();
		return true;
	}
	overlayReturn = back;
	overlay = new BrowserWindow({
		width: 380,
		height: 560,
		minWidth: 280,
		minHeight: 320,
		frame: false,
		transparent: true,
		backgroundColor: '#00000000',
		alwaysOnTop: true,
		title: 'Burble',
		webPreferences: {
			preload: path.join(__dirname, 'preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true
		}
	});
	pinOnTop(overlay, true);
	keepPinned(overlay);
	overlay.loadURL(`${APP_ORIGIN}${page}?overlay=1`);
	overlay.on('closed', () => {
		overlay = null;
		if (win && !win.isDestroyed()) {
			win.loadURL(`${APP_ORIGIN}${overlayReturn}`);
			win.show();
		}
	});
	win.hide();
	win.loadURL(`${APP_ORIGIN}/`);
	return true;
}

handle('overlay:open', (_event, code, messages) => {
	if (typeof code !== 'string' || !ROOM_CODE.test(code)) return false;
	if (overlay) return openOverlay('', ''); // already open: just bring it forward
	handoff = { code, messages };
	overlayCode = code;
	return openOverlay(`/room/${code}`, `/room/${code}`);
});
// DMs live on the server, so nothing is handed over: both windows just load the thread.
handle('overlay:open-dm', (_event, username) => {
	if (typeof username !== 'string' || !USERNAME.test(username)) return false;
	if (!overlay) overlayCode = '';
	return openOverlay(`/dm/${username}`, `/dm/${username}`);
});
handle('overlay:close', (_event, messages) => {
	if (!overlay) return;
	if (overlayCode) handoff = { code: overlayCode, messages };
	overlay.close();
});
handle('overlay:take-handoff', (_event, code) => {
	if (!handoff || handoff.code !== code) return null;
	const { messages } = handoff;
	handoff = null;
	return messages;
});

// Desktop-only update bridge (see electron/preload.cjs and DesktopUpdate.svelte).
handle('app:get-version', () => app.getVersion());
handle('update:get-state', () => updateStatus);
handle('update:check', async () => {
	if (canAutoUpdate && !downloading) {
		try {
			await autoUpdater.checkForUpdates();
		} catch (error) {
			console.warn('[updater] check failed:', error?.message ?? error);
		}
	}
	return updateStatus;
});
handle('update:download', async () => {
	if (!canAutoUpdate || updateStatus.state !== 'available') return;
	downloading = true;
	try {
		await autoUpdater.downloadUpdate();
	} catch (error) {
		// The 'error' listener publishes the failure; swallow the rejection so
		// the renderer's invoke() does not throw.
		console.warn('[updater] download failed:', error?.message ?? error);
	}
});
handle('update:install', () => {
	if (!canAutoUpdate) return;
	// Closes the app, runs the installer, and relaunches on Windows/macOS.
	autoUpdater.quitAndInstall();
});

/**
 * @param {string} url
 */
function createWindow(url) {
	win = new BrowserWindow({
		width: 1200,
		height: 800,
		title: 'Burble',
		webPreferences: {
			preload: path.join(__dirname, 'preload.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true
		}
	});

	win.loadURL(url);
}

// Guards go on every web contents (main window and any popup it opens), not just `win`.
// Compare exact origins: a prefix check would also match e.g. `https://<app>.vercel.app.evil.com`.
const inAppOrigins = [APP_ORIGIN, 'https://accounts.google.com'];
// Only hand web links to the OS; file:, smb:, custom schemes etc. can launch local programs.
const openOutside = (/** @type {string} */ url) => {
	if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
};
app.on('web-contents-created', (_event, contents) => {
	// Keep app-origin and OAuth popups inside Electron (they share the session,
	// so sign-in cookies land in the app), send other external links to the browser.
	contents.setWindowOpenHandler(({ url }) => {
		if (inAppOrigins.includes(originOf(url) ?? '')) return { action: 'allow' };
		openOutside(url);
		return { action: 'deny' };
	});
	// In-window navigation may only go to our app or Google sign-in; everything else opens in the browser.
	contents.on('will-navigate', (event, url) => {
		if (inAppOrigins.includes(originOf(url) ?? '')) return;
		event.preventDefault();
		openOutside(url);
	});
});

// One window only: a second launch focuses the existing one.
if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on('second-instance', () => {
		const target = overlay ?? win;
		if (!target) return;
		if (target.isMinimized()) target.restore();
		target.focus();
	});

	app.whenReady().then(() => {
		setupAutoUpdates();
		// Denied: camera/location/notifications. Allowed on the app origin only: clipboard write ("Copy code")
		// and microphone for voice chat ('media' asking for audio and never video).
		const allowed = (
			/** @type {string} */ perm,
			/** @type {string} */ origin,
			/** @type {string[] | undefined} */ mediaTypes
		) => {
			if (originOf(origin) !== APP_ORIGIN) return false;
			if (perm === 'clipboard-sanitized-write') return true;
			// The check handler passes no mediaTypes (optional), so it only reports mic as granted.
			return (
				perm === 'media' &&
				(!mediaTypes || (mediaTypes.includes('audio') && !mediaTypes.includes('video')))
			);
		};
		// requestingUrl is the frame asking (an iframe must not inherit the top page's grant).
		session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) =>
			cb(
				allowed(
					perm,
					details.requestingUrl,
					'mediaTypes' in details ? (details.mediaTypes ?? []) : undefined
				)
			)
		);
		session.defaultSession.setPermissionCheckHandler((_wc, perm, origin, details) =>
			allowed(perm, origin, details.mediaType ? [details.mediaType] : undefined)
		);
		createWindow(isDev ? DEV_URL : PROD_URL);
		if (win) keepPinned(win);
	});
}

app.on('window-all-closed', () => {
	app.quit();
});
