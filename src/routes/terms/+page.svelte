<script lang="ts">
	import { resolve } from '$app/paths';
	import LegalContact from '#lib/components/legal-contact.svelte';
	import LegalPage from '#lib/components/legal-page.svelte';
	import { MIN_AGE } from '#lib/legal.ts';
</script>

<LegalPage title="Terms">
	<p>By creating an account or using Burble you agree to these terms.</p>

	<h2>Who can use Burble</h2>
	<p>
		You must be at least {MIN_AGE} years old. If you are younger than the age at which the law where you
		live lets you agree to this on your own (up to 16 in some EU countries), a parent or guardian must
		agree.
	</p>
	<p>
		Use an email address that is yours, keep your password to yourself, and don't pretend to be
		someone else.
	</p>

	<h2>What you may not do</h2>
	<ul>
		<li>Break the law, or help others break it</li>
		<li>Harass, threaten or bully people, or share their private information</li>
		<li>
			Share sexual content involving minors, or sexual pictures of anyone without their consent
		</li>
		<li>Send spam, scams or malware</li>
		<li>Collect other people's data, such as IP addresses of people in a room</li>
		<li>Attack or overload Burble, or get around its limits or a block</li>
	</ul>
	<p>
		You can block people and report them, or one of their messages. Rooms are not moderated: we
		can't see what is said there. Leave a room if something is wrong.
	</p>

	<h2>Your content</h2>
	<p>
		What you write and send stays yours, and you are responsible for it. You let us store and
		deliver it, only as far as Burble needs that to work. The
		<a href={resolve('/privacy')}>privacy policy</a> says what is stored and for how long. Older messages
		and photos are deleted automatically, so keep your own copy of anything important.
	</p>

	<h2>Removing accounts and content</h2>
	<p>
		We may delete content, or limit or delete accounts, that break these terms or put Burble or its
		users at risk. You can delete your account at any time in Settings.
	</p>

	<h2>No guarantees</h2>
	<p>
		Burble is free and comes as it is. It can be slow, unavailable or lose data, and we may change
		it or stop it. Don't use it for emergencies. As far as the law allows, we give no warranty and
		are not liable for damage from using it. Rights the law gives you as a consumer stay untouched.
	</p>

	<h2>Changes and contact</h2>
	<p>
		If these terms change, the date at the top changes too. For big changes we'll show a notice in
		Burble. If you keep using it after that, the new terms apply.
	</p>
	<LegalContact />
</LegalPage>
