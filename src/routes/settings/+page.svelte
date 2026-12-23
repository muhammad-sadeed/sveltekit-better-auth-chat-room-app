<script lang="ts">
	import { errorMessage } from '#lib/errors.ts';
	import { onMount, tick } from 'svelte';
	import SsrBoundary from '#lib/components/ssr-boundary.svelte';
	import { ArrowLeft, ImageUp, LogOut, Trash2 } from '@lucide/svelte';
	import { toast } from '@yusufceng1z/ding-svelte';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import Avatar from '#lib/components/avatar.svelte';
	import BlockedPeople from '#lib/components/blocked-people.svelte';
	import ChangePassword from '#lib/components/change-password.svelte';
	import DeleteAccount from '#lib/components/delete-account.svelte';
	import SignedInDevices from '#lib/components/signed-in-devices.svelte';
	import SignOut from '#lib/components/sign-out.svelte';
	import ToggleTheme from '#lib/components/ui/theme-toggle/Toggle.svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { reportBug } from '#lib/reports.remote.ts';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import { myProfile, uploadAvatar, removeAvatar, changeUsername } from '#lib/profile.remote.ts';
	import { getUser } from '#lib/auth.remote.ts';
	import { play, setSoundsOn, soundsOn } from '#lib/sounds.ts';
	import { push, turnOffPush, turnOnPush } from '#lib/push.svelte.ts';

	const SIZE = 256;
	// Read after hydration: the server can't know this browser's choice.
	let hydrated = $state(false);
	onMount(() => void (hydrated = true));
	const sounds = $derived(!hydrated || soundsOn());
	function toggleSounds(on: boolean) {
		setSoundsOn(on);
		if (on) play('message'); // preview
	}
	const PUSH_TEXT = {
		on: 'Messages, calls and friend requests, also when Burble is closed',
		off: 'Messages, calls and friend requests, also when Burble is closed',
		blocked:
			"Blocked by your browser. Allow notifications for this site in the browser's site settings, then turn them on here",
		desktop: 'Not available in the desktop app yet',
		install: 'Add Burble to your Home Screen first: tap Share, then Add to Home Screen',
		unsupported: "This browser doesn't support notifications"
	};
	let pushBusy = $state(false);
	let pushFailed = $state(false);
	async function togglePush(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		pushBusy = true;
		pushFailed = false;
		try {
			await (input.checked ? turnOnPush() : turnOffPush());
		} catch {
			pushFailed = true;
			toast.error("Couldn't turn on notifications");
		} finally {
			pushBusy = false;
			input.checked = push.state === 'on'; // the prompt may have been dismissed
		}
	}
	let fileInput: HTMLInputElement | undefined = $state();
	let uploadForm: HTMLFormElement | undefined = $state();
	let preparing = $state(false);
	let removing = $state(false);
	let clientError = $state('');

	function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
		return new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
	}

	/** Centered square crop, resized to 256x256, as WebP (JPEG if the browser can't encode WebP; PNG could exceed 200 KB). */
	async function prepare(file: File) {
		// Decoding a huge file can stall or crash the tab.
		if (file.size > 25 * 1024 * 1024) throw new Error('too big');
		const bmp = await createImageBitmap(file);
		const side = Math.min(bmp.width, bmp.height);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = SIZE;
		canvas
			.getContext('2d')!
			.drawImage(
				bmp,
				(bmp.width - side) / 2,
				(bmp.height - side) / 2,
				side,
				side,
				0,
				0,
				SIZE,
				SIZE
			);
		bmp.close();
		let blob = await toBlob(canvas, 'image/webp', 0.85);
		if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', 0.85);
		if (!blob) throw new Error('encode');
		const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
		return new File([blob], `avatar.${ext}`, { type: blob.type });
	}

	async function onPick() {
		const input = fileInput;
		const picked = input?.files?.[0];
		if (!input || !picked) return;
		clientError = '';
		preparing = true;
		try {
			const out = await prepare(picked);
			const dt = new DataTransfer();
			dt.items.add(out);
			input.files = dt.files;
			uploadForm?.requestSubmit();
		} catch {
			clientError = "Couldn't read that image";
		} finally {
			preparing = false;
		}
	}

	async function remove() {
		removing = true;
		try {
			await removeAvatar();
			// getUser() feeds the home nav avatar; refresh it in a fresh request so it sees the new image.
			await Promise.all([myProfile().refresh(), getUser().refresh()]);
			toast.success('Profile picture removed');
		} catch (e) {
			toast.error(errorMessage(e));
		} finally {
			removing = false;
		}
	}
</script>

{#snippet toggle(
	id: string,
	label: string,
	checked: boolean,
	onchange: (e: Event & { currentTarget: HTMLInputElement }) => void,
	disabled = false
)}
	<input
		{id}
		type="checkbox"
		role="switch"
		aria-label={label}
		aria-describedby="{id}-description"
		{checked}
		{disabled}
		{onchange}
		class="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-input transition-colors outline-none before:absolute before:top-0.5 before:left-0.5 before:size-5 before:rounded-full before:bg-background before:shadow-sm before:transition-transform checked:bg-primary checked:before:translate-x-5 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50"
	/>
{/snippet}

<svelte:head><title>Settings · Burble</title></svelte:head>

<ChatBackdrop class="absolute inset-0 -z-10" />

<main
	class="mx-auto flex w-full max-w-xl animate-in flex-col gap-6 px-6 py-10 duration-300 fill-mode-both fade-in slide-in-from-bottom-1 motion-reduce:animate-none max-md:pb-[calc(var(--nav-h)+2.5rem+env(safe-area-inset-bottom))]"
>
	<div class="flex items-center gap-3">
		<Button
			variant="ghost"
			size="icon-sm"
			class="max-md:hidden"
			href="/"
			aria-label="Back"
			title="Back"
		>
			<ArrowLeft />
		</Button>
		<h1 class="text-2xl font-semibold tracking-tight">Settings</h1>
	</div>

	<SsrBoundary>
		{#snippet pending()}
			<Skeleton class="h-40 w-full rounded-xl" />
			<Skeleton class="h-40 w-full rounded-xl" />
		{/snippet}

		{@const me = await myProfile()}

		<Card.Root>
			<Card.Header>
				<Card.Title>Profile picture</Card.Title>
				<Card.Description>Friends see it next to your name</Card.Description>
			</Card.Header>
			<Card.Content class="flex flex-col gap-3">
				<div class="flex items-center gap-4">
					<Avatar name={me.name} image={me.image} class="size-20 text-2xl" />
					<div class="flex flex-wrap gap-2">
						<Button
							variant="outline"
							loading={preparing || uploadAvatar.pending > 0}
							onclick={() => fileInput?.click()}
						>
							<ImageUp />
							Upload picture
						</Button>
						{#if me.image}
							<Button
								variant="ghost"
								class="text-muted-foreground"
								loading={removing}
								onclick={remove}
							>
								<Trash2 />
								Remove
							</Button>
						{/if}
					</div>
				</div>
				<form
					{...uploadAvatar.enhance(async ({ submit }) => {
						try {
							await submit();
							if (uploadAvatar.fields.file.issues()?.length) return;
							await Promise.all([myProfile().refresh(), getUser().refresh()]);
							toast.success('Profile picture updated');
						} catch (e) {
							toast.error(errorMessage(e, "Couldn't upload that"));
						} finally {
							if (fileInput) fileInput.value = '';
						}
					})}
					bind:this={uploadForm}
					enctype="multipart/form-data"
					class="hidden"
				>
					<input
						{...uploadAvatar.fields.file.as('file')}
						bind:this={fileInput}
						accept="image/png,image/jpeg,image/webp,image/gif"
						onchange={onPick}
					/>
				</form>
				{#if clientError}
					<p class="text-sm text-destructive">{clientError}</p>
				{/if}
				{#each uploadAvatar.fields.file.issues() ?? [] as issue (issue.message)}
					<p class="text-sm text-destructive">{issue.message}</p>
				{/each}
			</Card.Content>
		</Card.Root>

		<Card.Root>
			{#if me.username}
				<form
					{...changeUsername.enhance(async ({ element, submit }) => {
						let ok = false;
						try {
							ok = await submit();
						} catch (e) {
							toast.error(errorMessage(e));
						}
						if (!ok) return;
						const r = changeUsername.result;
						if (r && !r.unchanged) toast.success(`Username changed to @${r.username}`);
						await tick();
						if (element.isConnected) HTMLFormElement.prototype.reset.call(element);
					})}
					class="flex flex-col gap-6"
				>
					<Card.Header>
						<Card.Title>Username</Card.Title>
						<Card.Description>
							You're <span class="font-medium text-foreground">@{me.username}</span>
						</Card.Description>
					</Card.Header>
					<Card.Content class="grid gap-2">
						<Label for="username">New username</Label>
						<Input
							{...changeUsername.fields.username.as('text', me.username)}
							id="username"
							autocomplete="off"
							maxlength={21}
							required
						/>
						{#each changeUsername.fields.username.issues() ?? [] as issue (issue.message)}
							<p class="text-sm text-destructive">{issue.message}</p>
						{/each}
						<p class="text-xs text-muted-foreground">
							3–20 letters, numbers or _. Your old name stays reserved for you for 30 days.
						</p>
					</Card.Content>
					<Card.Footer>
						<Button type="submit" class="w-full" loading={changeUsername.pending > 0}>Save</Button>
					</Card.Footer>
				</form>
			{:else}
				<Card.Header>
					<Card.Title>Username</Card.Title>
					<Card.Description>
						You haven't picked one yet.
						<a
							href={resolve('/friends')}
							class="font-medium text-foreground underline underline-offset-4"
						>
							Pick a username
						</a>
					</Card.Description>
				</Card.Header>
			{/if}
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>Account</Card.Title>
			</Card.Header>
			<Card.Content>
				<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
					<dt class="text-muted-foreground">Name</dt>
					<dd class="truncate">{me.name}</dd>
					<dt class="text-muted-foreground">Email</dt>
					<dd class="truncate">{me.email}</dd>
				</dl>
			</Card.Content>
		</Card.Root>

		<ChangePassword email={me.email} />
		<SignedInDevices />

		<Card.Root>
			<Card.Header class="flex items-center justify-between gap-4">
				<label for="notifications" class="flex flex-1 cursor-pointer flex-col gap-2">
					<Card.Title>Notifications</Card.Title>
					<Card.Description>
						<span id="notifications-description">
							{pushFailed
								? "Couldn't turn on notifications. Reload the page and try again"
								: PUSH_TEXT[push.state]}
						</span>
					</Card.Description>
				</label>
				{@render toggle(
					'notifications',
					'Notifications',
					push.state === 'on',
					togglePush,
					pushBusy || (push.state !== 'on' && push.state !== 'off')
				)}
			</Card.Header>
		</Card.Root>

		<Card.Root>
			<Card.Header class="flex items-center justify-between gap-4">
				<label for="sounds" class="flex flex-1 cursor-pointer flex-col gap-2">
					<Card.Title>Sounds</Card.Title>
					<Card.Description
						><span id="sounds-description">Messages and calls</span></Card.Description
					>
				</label>
				{@render toggle('sounds', 'Sounds', sounds, (e) => toggleSounds(e.currentTarget.checked))}
			</Card.Header>
		</Card.Root>

		<Card.Root class="md:hidden">
			<Card.Header class="flex items-center justify-between gap-4">
				<div class="flex flex-col gap-2">
					<Card.Title>Appearance</Card.Title>
					<Card.Description>Light or dark</Card.Description>
				</div>
				<ToggleTheme />
			</Card.Header>
		</Card.Root>

		<BlockedPeople />

		<Card.Root>
			<form
				{...reportBug.enhance(async ({ submit }) => {
					try {
						await submit();
						if (reportBug.fields.details.issues()?.length) return;
						reportBug.fields.details.set('');
						toast.success('Thanks — we got your report');
					} catch (e) {
						toast.error(errorMessage(e, "Couldn't send the report"));
					}
				})}
				class="flex flex-col gap-6"
			>
				<Card.Header>
					<Card.Title>Report a problem</Card.Title>
					<Card.Description>Found a bug or have feedback? Tell us what happened</Card.Description>
				</Card.Header>
				<Card.Content class="grid gap-2">
					<Label for="bug-details">Details</Label>
					<textarea
						{...reportBug.fields.details.as('text')}
						id="bug-details"
						rows="4"
						maxlength={2000}
						required
						class="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
					></textarea>
					<input {...reportBug.fields.page.as('hidden', page.url.pathname)} />
					{#each reportBug.fields.details.issues() ?? [] as issue (issue.message)}
						<p class="text-sm text-destructive">{issue.message}</p>
					{/each}
				</Card.Content>
				<Card.Footer>
					<Button type="submit" class="w-full" loading={reportBug.pending > 0}>Send report</Button>
				</Card.Footer>
			</form>
		</Card.Root>

		<div class="md:hidden">
			<SignOut variant="outline" class="w-full">
				<LogOut />
				Sign out
			</SignOut>
		</div>

		{#if me.username}<DeleteAccount username={me.username} />{/if}

		<p class="flex justify-center gap-4 text-sm text-muted-foreground">
			<a
				href={resolve('/privacy')}
				class="underline-offset-4 hover:text-foreground hover:underline"
			>
				Privacy
			</a>
			<a href={resolve('/terms')} class="underline-offset-4 hover:text-foreground hover:underline">
				Terms
			</a>
		</p>
	</SsrBoundary>
</main>
