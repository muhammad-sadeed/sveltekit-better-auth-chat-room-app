<script lang="ts" module>
	export type ReportTarget =
		{ kind: 'user'; username: string } | { kind: 'message'; messageId: string; username: string };
</script>

<script lang="ts">
	import { toast } from '@yusufceng1z/ding-svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { reportUser, reportMessage } from '#lib/reports.remote.ts';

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
	let target: ReportTarget | null = $state(null);
	let reason: Reason = $state('spam');
	let details = $state('');
	let sending = $state(false);

	export function show(t: ReportTarget) {
		target = t;
		reason = 'spam';
		details = '';
		dialog?.showModal();
		select?.focus();
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!target) return;
		sending = true;
		try {
			const d = details.trim() || undefined;
			if (target.kind === 'user')
				await reportUser({ username: target.username, reason, details: d });
			else await reportMessage({ messageId: target.messageId, reason, details: d });
			toast.success('Report sent');
			dialog?.close();
		} catch (err) {
			toast.error(
				(err as { body?: { message?: string } })?.body?.message ?? "Couldn't send the report"
			);
		} finally {
			sending = false;
		}
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="report-title"
	class="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/50"
>
	<form onsubmit={submit} class="flex flex-col gap-4 p-5">
		<div class="flex flex-col gap-1">
			<h2 id="report-title" class="text-base font-semibold">
				{target?.kind === 'message' ? 'Report message' : 'Report user'}
			</h2>
			<p class="text-sm text-muted-foreground">
				{target?.kind === 'message' ? 'From' : ''} @{target?.username}. Our team will review it.
			</p>
		</div>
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
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => dialog?.close()}>Cancel</Button>
			<Button type="submit" loading={sending}>Send report</Button>
		</div>
	</form>
</dialog>
