<script lang="ts">
	import { Check, UserPlus } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { errorMessage } from '#lib/errors.ts';
	import { Button } from '#lib/components/ui/button/index.js';
	import { addFriend, friends } from '#lib/social.remote.ts';

	// Add / accept a friend from a room. Used by person-menu and people-list.
	let {
		username,
		compact = false,
		shown = () => true,
		done
	}: {
		/** Without the @, from a verified ticket. */
		username: string;
		/** A list row: short labels. */
		compact?: boolean;
		/** Whether an inline error would still be seen. */
		shown?: () => boolean;
		done?: () => void;
	} = $props();

	const list = $derived(friends());
	const has = (people?: { username: string }[]) => !!people?.some((p) => p.username === username);
	// A form object fits one <form>, and the menu and the list can hold the same person.
	const add = $derived(addFriend.for(`${compact ? 'list' : 'menu'}:${username}`));
	const incoming = $derived(has(list.current?.incoming));
	const state = $derived(
		has(list.current?.friends)
			? compact
				? 'Friends'
				: "You're friends"
			: has(list.current?.outgoing)
				? 'Request sent'
				: ''
	);
</script>

{#if state}
	<p class="flex h-8 shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
		<Check class="size-4" />
		{state}
	</p>
{:else}
	<form
		{...add.enhance(async (form) => {
			const to = username; // the menu may show someone else by the time this answers
			try {
				if (!(await form.submit())) {
					const issue = form.fields.username.issues()?.[0];
					if (issue && (compact || username !== to || !shown())) toast.error(issue.message);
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
			if (username === to) done?.();
		})}
		class="flex shrink-0 flex-col gap-2"
	>
		<input {...add.fields.username.as('hidden', username)} />
		<Button
			type="submit"
			size="sm"
			variant={compact ? 'outline' : 'default'}
			class={compact ? '' : 'w-full'}
			loading={add.pending > 0}
			aria-label={compact
				? incoming
					? `Accept friend request from @${username}`
					: `Add friend @${username}`
				: undefined}
		>
			<UserPlus />
			{#if compact}
				{incoming ? 'Accept' : 'Add friend'}
			{:else}
				{incoming ? 'Accept friend request' : 'Add friend'}
			{/if}
		</Button>
		{#if !compact}
			{#each add.fields.username.issues() ?? [] as issue (issue.message)}
				<p class="text-sm text-destructive" role="alert">{issue.message}</p>
			{/each}
		{/if}
	</form>
{/if}
