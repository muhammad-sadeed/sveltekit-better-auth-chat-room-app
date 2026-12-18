<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Bubble from '#lib/components/ui/bubble/index.js';
	import * as Message from '#lib/components/ui/message/index.js';
	import * as MessageScroller from '#lib/components/ui/message-scroller/index.js';
	import { selfId } from 'trystero';
	import { Room, MAX_TEXT } from '#lib/chat/room.svelte.ts';
	import { roomTicket } from '#lib/rooms.remote.ts';
	import ChatBackdrop from '#lib/components/chat-backdrop.svelte';
	import AlwaysOnTopToggle from '#lib/components/always-on-top-toggle.svelte';

	let { data } = $props();

	let room: Room | undefined = $state.raw();
	let text = $state('');

	let failed = $state(false);

	let online = $state(true);
	let hadPeers = $state(false);

	onMount(() => {
		let closed = false;
		const getTicket = () => roomTicket({ code: data.code, peerId: selfId });
		getTicket()
			.then((ticket) => {
				if (closed) return;
				room = new Room({ ...data, ticket });
			})
			.catch((err) => {
				console.error('Failed to join room:', err);
				failed = true;
			});
		// Tickets live 24h; refresh so peers joining a long-open tab can still verify us.
		const refresh = setInterval(
			() =>
				getTicket()
					.then((t) => room?.setTicket(t))
					.catch(() => {}),
			12 * 3600 * 1000
		);
		online = navigator.onLine;
		const setOnline = () => (online = navigator.onLine);
		addEventListener('online', setOnline);
		addEventListener('offline', setOnline);
		return () => {
			closed = true;
			clearInterval(refresh);
			removeEventListener('online', setOnline);
			removeEventListener('offline', setOnline);
			room?.close();
		};
	});

	function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t || !room) return;
		room.send(t);
		text = '';
	}

	async function copyCode() {
		try {
			await navigator.clipboard.writeText(data.code);
			toast.success('Room code copied');
		} catch {
			toast.error(`Couldn't copy. Code is ${data.code}`);
		}
	}

	const peerCount = $derived(room?.peerCount ?? 0);
	$effect(() => {
		if (peerCount > 0) hadPeers = true;
	});
	const peerNames = $derived(
		Object.values(room?.peers ?? {})
			.map((p) => p.name)
			.join(', ')
	);
</script>

<svelte:head>
	<title>Room {data.code} · P2P Chat</title>
</svelte:head>

<ChatBackdrop class="absolute inset-0 -z-10" />

<div class="mx-auto flex h-dvh max-w-2xl flex-col gap-4 p-4">
	<header class="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2">
		<div class="min-w-0">
			<h1 class="text-lg font-semibold">Room <span class="font-mono">{data.code}</span></h1>
			<p class="truncate text-sm text-muted-foreground" title={peerNames} role="status">
				{#if failed}
					Couldn't join. Reload to try again.
				{:else if !room}
					Connecting…
				{:else if !online}
					You're offline. Waiting for the network…
				{:else if peerCount === 0 && hadPeers}
					Everyone left or the connection dropped. Waiting for peers…
				{:else if peerCount === 0}
					Waiting for others to join
				{:else}
					{peerCount} {peerCount === 1 ? 'peer' : 'peers'} connected
				{/if}
			</p>
		</div>
		<div class="flex shrink-0 gap-2">
			<AlwaysOnTopToggle variant="outline" size="icon-sm" />
			<Button variant="outline" size="sm" onclick={copyCode}>Copy code</Button>
			<Button variant="outline" size="sm" href="/">Leave</Button>
		</div>
	</header>

	<MessageScroller.Provider autoScroll>
		<MessageScroller.Root class="flex-1 rounded-md border bg-background">
			<MessageScroller.Viewport>
				<MessageScroller.Content class="gap-4 px-3 py-4" role="log" aria-live="polite">
					{#each room?.messages ?? [] as m (m.key)}
						<MessageScroller.Item messageId={m.key}>
							<Message.Root align={m.mine ? 'end' : 'start'}>
								<Message.Content>
									<Message.Header>
										{m.mine ? 'You' : m.name}
										{#if m.relayed}<span class="ml-1 text-muted-foreground">· earlier</span>{/if}
									</Message.Header>
									<Bubble.Root variant={m.mine ? 'default' : 'muted'}>
										<Bubble.Content class="break-words whitespace-pre-wrap">{m.text}</Bubble.Content
										>
									</Bubble.Root>
								</Message.Content>
							</Message.Root>
						</MessageScroller.Item>
					{:else}
						<p class="m-auto py-12 text-center text-sm text-muted-foreground">
							No messages yet. Share the code and say hi.
						</p>
					{/each}
				</MessageScroller.Content>
			</MessageScroller.Viewport>
			<MessageScroller.Button />
		</MessageScroller.Root>
	</MessageScroller.Provider>

	<form onsubmit={send} class="flex gap-2">
		<Input
			bind:value={text}
			placeholder="Type a message"
			aria-label="Message"
			autocomplete="off"
			maxlength={MAX_TEXT}
		/>
		<Button type="submit" disabled={!room || !text.trim()}>Send</Button>
	</form>
</div>
