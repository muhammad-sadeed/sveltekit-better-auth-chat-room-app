<script lang="ts">
	import { tick } from 'svelte';
	import { Check, UserPlus } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { errorMessage } from '#lib/errors.ts';
	import { Button } from '#lib/components/ui/button/index.js';
	import { addFriend, friends } from '#lib/social.remote.ts';

	// One shared native popover, like reaction-picker.svelte.
	let el: HTMLDivElement;
	/** Without the @. Set on first open; nothing is fetched before that. */
	let username = $state('');
	const list = $derived(username ? friends() : null);
	const has = (people?: { username: string }[]) => !!people?.some((p) => p.username === username);
	const add = $derived(addFriend.for(username));

	/** `handle` is an @username from a verified ticket. */
	export async function open(anchor: HTMLElement, handle: string) {
		username = handle.slice(1);
		el.showPopover();
		list?.refresh().catch(() => {}); // the button still works without it, the server decides
		await tick();
		const a = anchor.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = el;
		el.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w - 8))}px`;
		// Pinned by the edge next to the name: the height changes when friends() answers.
		const below = a.bottom + 4 + h <= innerHeight - 8;
		el.style.top = below ? `${a.bottom + 4}px` : 'auto';
		el.style.bottom = below ? 'auto' : `${innerHeight - a.top + 4}px`;
		el.focus(); // not the button: it goes away if friends() says we're friends already
	}
</script>

<div
	bind:this={el}
	popover="auto"
	tabindex="-1"
	role="dialog"
	aria-labelledby="person-menu-name"
	class="fixed inset-auto m-0 w-56 flex-col gap-2 rounded-2xl border bg-popover p-3 text-popover-foreground shadow-md outline-none open:flex"
>
	<p id="person-menu-name" class="truncate text-sm font-medium">@{username}</p>
	{#if has(list?.current?.friends)}
		<p class="flex h-8 items-center gap-1.5 text-sm text-muted-foreground">
			<Check class="size-4" /> You're friends
		</p>
	{:else if has(list?.current?.outgoing)}
		<p class="flex h-8 items-center gap-1.5 text-sm text-muted-foreground">
			<Check class="size-4" /> Request sent
		</p>
	{:else if username}
		<form
			{...add.enhance(async (form) => {
				const to = username; // the menu may show someone else by the time this answers
				try {
					if (!(await form.submit())) {
						const issue = form.fields.username.issues()?.[0];
						if (issue && (username !== to || !el.matches(':popover-open')))
							toast.error(issue.message);
						return;
					}
				} catch (e) {
					toast.error(errorMessage(e));
					return;
				}
				toast.success(
					form.result?.ok === 'Request sent'
						? `Friend request sent to @${to}`
						: `You're now friends with @${to}`
				);
				if (username === to) el.hidePopover();
			})}
			class="flex flex-col gap-2"
		>
			<input {...add.fields.username.as('hidden', username)} />
			<Button type="submit" size="sm" class="w-full" loading={add.pending > 0}>
				<UserPlus />
				{has(list?.current?.incoming) ? 'Accept friend request' : 'Add friend'}
			</Button>
			{#each add.fields.username.issues() ?? [] as issue (issue.message)}
				<p class="text-sm text-destructive" role="alert">{issue.message}</p>
			{/each}
		</form>
	{/if}
</div>
