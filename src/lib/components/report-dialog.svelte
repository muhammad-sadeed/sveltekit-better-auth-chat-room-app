<script lang="ts" module>
	export type ReportTarget =
		/** `block`: with a report if wanted. `id`: from a verified room ticket. */
		| { kind: 'user' | 'block'; username: string; id?: string }
		| { kind: 'message'; messageId: string; username: string };
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import { errorMessage } from '#lib/errors.ts';
	import { toast } from '@yusufceng1z/ding-svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { reportUser, reportMessage } from '#lib/reports.remote.ts';
	import { blockUser, friends } from '#lib/social.remote.ts';
	import { call } from '#lib/chat/call.svelte.ts';
	import { ENDED_DAYS } from '#lib/chat/dm.ts';

	let { onblock }: { onblock?: () => void } = $props();

	const REASONS = [
		['spam', 'Spam'],
		['harassment', 'Harassment'],
		['impersonation', 'Impersonation'],
		['inappropriate', 'Inappropriate content'],
		['other', 'Other']
	] as const;
	type Reason = (typeof REASONS)[number][0];

	let dialog: HTMLDialogElement | undefined = $state();
	let select: HTMLSelectElement | undefined = $state();
	let target = $state<ReportTarget | null>(null);
	let reason: Reason = $state('spam');
	let details = $state('');
	let sending = $state(false);
	let alsoReport = $state(false);
	const blocking = $derived(target?.kind === 'block');
	let messages = $state(false);
	/** Only once the server says so: until then, say what happens to the chat. */
	let stranger = $state(false);
	let shows = 0;
	let blocked = false;
	/** In the dialog, not a toast: those are dimmed and unread by screen readers while it's open. */
	let problem = $state('');

	export async function show(t: ReportTarget) {
		target = t;
		reason = 'spam';
		details = '';
		alsoReport = messages = stranger = blocked = false;
		problem = '';
		const seq = ++shows;
		if (t.kind === 'block') {
			const list = friends();
			list
				.refresh()
				.then(() => {
					if (seq !== shows || !list.current) return;
					// The username may be an old one (from a room ticket).
					stranger = !list.current.friends.some(
						(f) => f.username === t.username || (t.id && f.id === t.id)
					);
				})
				.catch(() => {});
		}
		await tick();
		dialog?.showModal();
		select?.focus();
	}

	/** Blocks first: nothing about the report may get in the way. */
	async function block(username: string, ticketId?: string) {
		const { id } = await blockUser({ username, id: ticketId });
		blocked = true;
		// The call is over for the server already; don't wait for the next poll to stop talking.
		if (call.friend?.username === username) void call.hangup(undefined, false);
		if (alsoReport) {
			try {
				await reportUser({ username, id, reason, details: details.trim() || undefined, messages });
			} catch (err) {
				// It stays open as a plain report, with what was typed, to try again.
				target = { kind: 'user', username, id };
				problem = `Blocked, but the report wasn't sent: ${errorMessage(err)}`;
				return;
			}
		}
		toast.success(alsoReport ? `Blocked and reported @${username}` : `Blocked @${username}`);
		dialog?.close();
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!target) return;
		sending = true;
		try {
			const d = details.trim() || undefined;
			if (target.kind === 'block') return await block(target.username, target.id);
			if (target.kind === 'message')
				await reportMessage({ messageId: target.messageId, reason, details: d });
			else
				await reportUser({
					username: target.username,
					id: target.id,
					reason,
					details: d,
					messages
				});
			toast.success('Report sent');
			dialog?.close();
		} catch (err) {
			toast.error(errorMessage(err, blocking ? "Couldn't block them" : "Couldn't send the report"));
		} finally {
			sending = false;
		}
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="report-title"
	onclose={() => blocked && onblock?.()}
	class="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/50"
>
	<form onsubmit={submit} class="flex flex-col gap-4 p-5">
		<div class="flex flex-col gap-1">
			<h2 id="report-title" class="text-base font-semibold">
				{blocking
					? `Block @${target?.username}?`
					: target?.kind === 'message'
						? 'Report message'
						: 'Report user'}
			</h2>
			{#if blocking}
				<div class="flex flex-col gap-2 text-sm text-muted-foreground">
					{#if !stranger}
						<p>
							You'll stop being friends, and your chat disappears for both of you. We keep it hidden
							for up to {ENDED_DAYS} days in case one of you reports it.
						</p>
					{/if}
					<p>Their messages, calls and friend requests won't reach you. They aren't told.</p>
					<p>
						In a room you're both in, you won't see or hear them, but they can still see what you
						write there.
					</p>
				</div>
			{:else}
				<p class="text-sm text-muted-foreground">
					{target?.kind === 'message' ? 'From' : ''} @{target?.username}. Our team will review it.
				</p>
			{/if}
		</div>
		{#if blocking}
			<label class="flex items-center gap-2 text-sm">
				<input type="checkbox" bind:checked={alsoReport} class="size-4 accent-primary" />
				Also report @{target?.username}
			</label>
		{/if}
		{#if !blocking || alsoReport}
			<div class="grid gap-2">
				<Label for="report-reason">Reason</Label>
				<select
					id="report-reason"
					bind:this={select}
					bind:value={reason}
					class="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					{#each REASONS as [value, label] (value)}
						<option {value}>{label}</option>
					{/each}
				</select>
			</div>
			<div class="grid gap-2">
				<Label for="report-details">Details (optional)</Label>
				<textarea
					id="report-details"
					bind:value={details}
					maxlength={1000}
					rows="3"
					class="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
				></textarea>
			</div>
			{#if target?.kind !== 'message'}
				<label class="flex items-start gap-2 text-sm">
					<input
						type="checkbox"
						bind:checked={messages}
						class="mt-0.5 size-4 shrink-0 accent-primary"
					/>
					<span>
						Include their recent messages
						<span class="block text-muted-foreground">
							Up to 20 direct messages they sent you. Our team can read them.
						</span>
					</span>
				</label>
			{/if}
		{/if}
		{#if problem}
			<p class="text-sm text-destructive" role="alert">{problem}</p>
		{/if}
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => dialog?.close()}>Cancel</Button>
			<Button type="submit" variant={blocking ? 'destructive' : 'default'} loading={sending}>
				{blocking ? (alsoReport ? 'Report and block' : 'Block') : 'Send report'}
			</Button>
		</div>
	</form>
</dialog>
