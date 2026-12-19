export const errMsg = (e: unknown) =>
	(e as { body?: { message?: string } })?.body?.message ?? 'Something went wrong';

export const fieldCls =
	'h-9 rounded-3xl border border-transparent bg-input/50 px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';

export const areaCls =
	'w-full rounded-xl border border-transparent bg-input/50 px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30';

export const dateTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: 'medium',
	timeStyle: 'short'
});

export const pageCount = (total: number, per: number) => Math.max(1, Math.ceil(total / per));
