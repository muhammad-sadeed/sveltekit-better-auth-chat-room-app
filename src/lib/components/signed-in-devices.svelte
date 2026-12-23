<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { accountSecurity, signOutDevice, signOutOthers } from '#lib/auth.remote.ts';
	import { errorMessage } from '#lib/errors.ts';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';

	const devices = $derived((await accountSecurity()).devices);
	let busy = $state(''); // a session id, or 'all'

	const DAY = 24 * 3600_000;
	/** The server notes activity at most once a day, so nothing finer is known. */
	function lastActive(ts: number) {
		const days = Math.floor((Date.now() - ts) / DAY);
		if (days < 1) return 'Active in the last day';
		return `Active about ${days} ${days === 1 ? 'day' : 'days'} ago`;
	}
	const date = (ts: number) =>
		new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(ts);

	async function run(id: string, job: () => Promise<void>, done: string) {
		busy = id;
		try {
			await job();
			toast.success(done);
		} catch (e) {
			toast.error(errorMessage(e));
			// Shows what's true now; goes to /login if it was this device that got signed out.
			accountSecurity()
				.refresh()
				.catch(() => {});
		} finally {
			busy = '';
		}
	}
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Signed-in devices</Card.Title>
		<Card.Description>
			If you don't recognize one, sign it out and change your password
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<ul class="flex flex-col gap-4">
			{#each devices as d (d.id)}
				<li class="flex items-center gap-3">
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="text-sm font-medium">{d.name}</span>
						<span class="text-xs text-muted-foreground">
							{d.current ? 'This device' : lastActive(d.active)} · signed in {date(d.signedIn)}
						</span>
					</span>
					{#if !d.current}
						<Button
							size="sm"
							variant="outline"
							loading={busy === d.id}
							disabled={busy !== ''}
							aria-label="Sign out {d.name}, signed in {date(d.signedIn)}"
							onclick={() => run(d.id, () => signOutDevice(d.id), `${d.name} is signed out`)}
						>
							Sign out
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
	</Card.Content>
	{#if devices.length > 1}
		<Card.Footer>
			<Button
				variant="outline"
				class="w-full"
				loading={busy === 'all'}
				disabled={busy !== ''}
				onclick={() => run('all', signOutOthers, 'Your other devices are signed out')}
			>
				Sign out all other devices
			</Button>
		</Card.Footer>
	{/if}
</Card.Root>
