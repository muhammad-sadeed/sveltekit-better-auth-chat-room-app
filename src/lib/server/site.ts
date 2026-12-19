import { db } from './mongo.ts';

export type SiteConfig = {
	banner: { text: string; tone: 'info' | 'warning' } | null;
	maintenance: { on: boolean; message: string };
};

const site = db.collection<{ _id: string } & Partial<SiteConfig>>('site');
const DEFAULT: SiteConfig = { banner: null, maintenance: { on: false, message: '' } };
const TTL = 15_000;
let cache: { at: number; cfg: SiteConfig } | null = null;

const clip = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '');

/** Cached per instance for 15 s (other instances see a change within that). Never throws. */
export async function getSiteConfig(): Promise<SiteConfig> {
	if (cache && Date.now() - cache.at < TTL) return cache.cfg;
	try {
		const doc = await site.findOne({ _id: 'config' });
		const cfg: SiteConfig = {
			banner:
				doc?.banner && clip(doc.banner.text)
					? {
							text: clip(doc.banner.text),
							tone: doc.banner.tone === 'warning' ? 'warning' : 'info'
						}
					: null,
			maintenance: { on: !!doc?.maintenance?.on, message: clip(doc?.maintenance?.message) }
		};
		cache = { at: Date.now(), cfg };
		return cfg;
	} catch (e) {
		console.error('getSiteConfig failed:', e);
		return cache?.cfg ?? DEFAULT;
	}
}

export async function setSiteConfig(cfg: SiteConfig) {
	await site.updateOne({ _id: 'config' }, { $set: cfg }, { upsert: true });
	cache = { at: Date.now(), cfg };
}
