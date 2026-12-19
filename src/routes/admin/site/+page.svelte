<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { adminSiteConfig, adminSetSiteConfig } from '#lib/admin.remote.ts';
	import { areaCls, errMsg, fieldCls } from '../ui.ts';

	let busy = $state('');

	async function save(
		key: string,
		cur: Awaited<ReturnType<typeof adminSiteConfig>>,
		patch: Partial<Awaited<ReturnType<typeof adminSiteConfig>>>,
		ok: string
	) {
		busy = key;
		try {
			await adminSetSiteConfig({ ...cur, ...patch });
			await adminSiteConfig().refresh();
			toast.success(ok);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = '';
		}
	}
</script>

<svelte:boundary>
	{#snippet pending()}
		<Skeleton class="h-64 w-full rounded-xl" />
	{/snippet}

	{@const cfg = await adminSiteConfig()}
	{@const state = {
		text: cfg.banner?.text ?? '',
		tone: cfg.banner?.tone ?? 'info',
		on: cfg.maintenance.on,
		message: cfg.maintenance.message
	}}

	<section class="flex flex-col gap-3 rounded-xl border bg-card p-5">
		<div class="flex items-center gap-2">
			<h2 class="text-sm font-medium">Banner</h2>
			<span class="text-xs text-muted-foreground">
				{cfg.banner ? `Showing (${cfg.banner.tone})` : 'Not shown'}
			</span>
		</div>
		{#key cfg.banner?.text + (cfg.banner?.tone ?? '')}
			<form
				class="flex flex-col gap-3"
				onsubmit={(e) => {
					e.preventDefault();
					const f = new FormData(e.currentTarget);
					const text = String(f.get('text') ?? '').trim();
					if (!text) return toast.error('Write a message first');
					save(
						'banner',
						cfg,
						{ banner: { text, tone: f.get('tone') === 'warning' ? 'warning' : 'info' } },
						'Banner shown'
					);
				}}
			>
				<textarea
					name="text"
					class={areaCls}
					rows="2"
					maxlength="300"
					aria-label="Banner text"
					placeholder="Shown at the top of every page"
					value={state.text}></textarea>
				<div class="flex flex-wrap items-center gap-2">
					<select name="tone" class={fieldCls} aria-label="Tone" value={state.tone}>
						<option value="info">Info</option>
						<option value="warning">Warning</option>
					</select>
					<Button type="submit" loading={busy === 'banner'}>Show</Button>
					{#if cfg.banner}
						<Button
							type="button"
							variant="outline"
							loading={busy === 'clear'}
							onclick={() => save('clear', cfg, { banner: null }, 'Banner cleared')}
						>
							Clear
						</Button>
					{/if}
				</div>
			</form>
		{/key}
	</section>

	<section class="flex flex-col gap-3 rounded-xl border bg-card p-5">
		<div class="flex items-center gap-2">
			<h2 class="text-sm font-medium">Maintenance</h2>
			<span class="text-xs text-muted-foreground">{cfg.maintenance.on ? 'On' : 'Off'}</span>
		</div>
		{#key cfg.maintenance.on + cfg.maintenance.message}
			<form
				class="flex flex-col gap-3"
				onsubmit={(e) => {
					e.preventDefault();
					const f = new FormData(e.currentTarget);
					const on = f.get('on') === 'on';
					if (
						on &&
						!cfg.maintenance.on &&
						!confirm('Everyone except admins will see the maintenance page. Turn on?')
					)
						return;
					save(
						'maint',
						cfg,
						{ maintenance: { on, message: String(f.get('message') ?? '').trim() } },
						'Maintenance saved'
					);
				}}
			>
				<label class="flex items-center gap-2 text-sm">
					<input type="checkbox" name="on" checked={state.on} />
					Maintenance mode
				</label>
				<textarea
					name="message"
					class={areaCls}
					rows="2"
					maxlength="300"
					aria-label="Maintenance message"
					placeholder="Message shown on the maintenance page"
					value={state.message}></textarea>
				<div>
					<Button type="submit" loading={busy === 'maint'}>Save</Button>
				</div>
			</form>
		{/key}
	</section>
</svelte:boundary>
