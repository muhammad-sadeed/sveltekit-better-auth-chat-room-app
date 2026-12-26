<script lang="ts">
	import { resolve } from '$app/paths';
	import LegalContact from '#lib/components/legal-contact.svelte';
	import LegalPage from '#lib/components/legal-page.svelte';
	import { MIN_AGE } from '#lib/legal.ts';

	// Written from the code. Change what's stored, for how long or who gets it: change this too, and
	// LEGAL_UPDATED.
</script>

<LegalPage title="Privacy policy">
	<p>
		This page says what Burble stores about you, for how long, and who else gets to see something.
		In short: what you write in rooms never reaches our server, direct messages do, and there are no
		ads and no analytics.
	</p>

	<h2>Your account</h2>
	<ul>
		<li>
			<strong>Name, email address and username.</strong> Kept until you delete your account. Friends and
			people you send a friend request to see your name, picture and username. They don't see your email
			address.
		</li>
		<li>
			<strong>Password,</strong> if you set one. Stored only as a hash, so we can't read it.
		</li>
		<li>
			<strong>Google sign-in,</strong> if you use it. Google gives us your name, email address, picture
			and an account number, and sign-in tokens we keep with your account. A Google picture is loaded
			from Google's servers by everyone who sees it, so Google learns their IP address.
		</li>
		<li>
			<strong>Sign in with Apple,</strong> if you use it in the iPhone app. Apple gives us your email
			address (or a private relay address that forwards to you), an account number and, the first time,
			your name. We also keep a token from Apple with your account, which we use to disconnect Burble
			from your Apple account when you delete it here.
		</li>
		<li><strong>Profile picture</strong> you upload. Kept until you change or remove it.</li>
		<li>
			<strong>Old usernames.</strong> When you change yours, the old one stays reserved for you for 30
			days. When you delete your account, your username is blocked for everyone for 30 days.
		</li>
		<li>
			<strong>Signed-in devices.</strong> For each: when you signed in, about when it was last used, its
			IP address and its browser type (for the Burble app, the app's version, your phone's system and
			its model). Deleted when you sign out, or about 30 days after you last used Burble there. You can
			see and end them in Settings.
		</li>
		<li>
			<strong>When you were last online.</strong> Only the latest time. Your friends see it.
		</li>
	</ul>

	<h2>Friends, direct messages and calls</h2>
	<ul>
		<li>
			<strong>Friends and friend requests.</strong> Kept until you or the other person ends them, or one
			of you deletes their account. For 30 days after a friendship ends, each of you sees the other under
			"Recently ended chats", to be able to report them, with the name and username they had then.
		</li>
		<li>
			<strong>People you blocked:</strong> who blocked whom, and when, with the name and username they
			had then. Kept until you unblock them or one of you deletes their account. We don't tell them.
		</li>
		<li>
			<strong>Direct messages</strong> are stored in our database: text, time, replies, reactions
			and how far each of you has read. They are <strong>not end-to-end encrypted</strong>: whoever
			runs the database can read them. We keep the newest 1,000 per chat.
		</li>
		<li>
			<strong>Photos in direct messages</strong> are stored too: the newest 30 per chat, and at most 30
			MB per sender, not counting ended chats. If all photos on Burble together take up too much room,
			the oldest are deleted first. Location and other hidden data are removed from still pictures before
			they are sent. GIFs are sent as they are.
		</li>
		<li>
			Deleting a message removes its text and photo for both of you. "Message deleted" stays in its
			place. When a friendship ends, also by blocking, the whole chat disappears for both of you. We
			keep its newest 200 messages and their photos hidden for 30 days, so that either of you can
			still report it, and then delete them. If you become friends again, you start with an empty
			chat.
		</li>
		<li>
			<strong>Calls.</strong> We store who is calling whom while it rings and during the call, at most
			6 hours. We don't hear or record calls: the sound goes from browser to browser.
		</li>
	</ul>

	<h2>Rooms</h2>
	<ul>
		<li>
			<strong>Messages, pictures and voice in rooms</strong> go encrypted from browser to browser. They
			don't pass through our server and we don't store them. They stay on the screens of the people in
			the room, and their browsers pass recent messages on to people who join later.
		</li>
		<li>
			<strong>Other people in a room, and people you call, can find out your IP address.</strong> That
			comes with connecting directly. It tells them roughly where you are and which internet provider
			you use. Only join rooms and answer calls from people you're fine with knowing that. They also get
			your username and your account's internal number.
		</li>
		<li>
			About the room itself we store its code, who created it, and when it was created and last
			used. It's deleted about 30 minutes after the last person leaves.
		</li>
	</ul>

	<h2>Reports</h2>
	<p>
		If you report a problem, a person or a message, we store what you wrote, who sent it, who it is
		about and, for a problem, the page and your browser type. A reported message is copied into the
		report. If you choose to include someone's recent messages, up to 20 that they sent you are
		copied, with up to 3 photos. Reports are kept even after the accounts are gone, so we can act on
		repeated abuse. A reported photo is copied too, if there is room. That copy is deleted about a
		day after we close the report, and in any case 90 days after the last report of it.
	</p>

	<h2>Notifications</h2>
	<p>
		If you turn on notifications, we store the address your browser gives us for them, until you
		turn them off or sign out, or about 30 days after you last used Burble there. Notifications go
		through the push service of your browser's maker (Google, Apple, Mozilla or Microsoft). Their
		content, with the sender's name and the start of the message, is encrypted, so they can't read
		it. They can see that and when you get one, and may hold it while your device is offline: a
		message for up to a day, a missed call or friend request for up to 3 days.
	</p>
	<p>
		If you use the Burble app on an Android phone, we store the notification address Google gives
		the app and a key the app makes, until you turn notifications off there or sign out, or about 30
		days after you last used the app. These notifications go through Google's Firebase. Their
		content is encrypted with that key, so Google can't read it. Google does learn that your phone
		got something, and when, and may hold it while your phone is offline, for as long as above.
	</p>
	<p>
		If you use the Burble app on an iPhone, the same applies with Apple in Google's place: we store
		the notification addresses Apple gives the app (one for messages, one for calls) and a key the
		app makes, and notifications go through the Apple Push Notification service. Their content is
		encrypted with that key, so Apple can't read it, but Apple learns that your phone got something,
		and when.
	</p>
	<p>
		If you turn on notifications through ntfy in the iPhone app, we make an address for you at
		ntfy.sh and store it, until you turn them off or sign out, or about 30 days after you last used
		the app. It's the same address if you turn them on again. We send ntfy only what kind of thing
		happened ("New message", "Incoming call"), never who it's from or what it says. ntfy learns when
		that happens, keeps it for some hours, in backups for up to 14 days, and passes it to your phone
		through Google and Apple.
		<a href="https://docs.ntfy.sh/privacy/" rel="noopener noreferrer">ntfy's privacy policy</a> covers
		its app.
	</p>

	<h2>Who else is involved</h2>
	<ul>
		<li>
			<strong>Vercel</strong> runs our website and server. All traffic between you and Burble goes through
			them, so they see your IP address and keep technical logs.
		</li>
		<li>
			<strong>MongoDB Atlas</strong> hosts the database with everything listed above as stored. Our server
			and database are in Mumbai, India.
		</li>
		<li>
			<strong>Resend</strong> sends our emails: sign-up codes and password links. They get your email
			address and the text of those emails.
		</li>
		<li>
			<strong>Apple,</strong> if you use the iPhone app: it signs you in if you choose Sign in with Apple,
			and delivers the app's notifications. If you hid your email address, our emails to you pass through
			Apple's relay.
		</li>
		<li>
			<strong>ntfy,</strong> if you turn it on in the iPhone app: it delivers notifications there, as
			described above.
		</li>
		<li>
			<strong>ImprovMX</strong> forwards what you send to our contact address to the owner's own inbox,
			so it handles your email address and your message.
		</li>
		<li>
			<strong>Public Nostr relays,</strong> run by others (such as relay.damus.io, nos.lol and relay.primal.net),
			help browsers find each other. While you use Burble your browser is connected to them. They see
			your IP address, random-looking codes that stand for a room, a call or your account, and when something
			happens. They don't see names or messages, and what browsers need to connect is encrypted.
		</li>
		<li>
			<strong>Google's STUN server</strong> tells your browser its own public address when you join a
			room or call, so it sees your IP address then.
		</li>
		<li>
			<strong>Our own relay (TURN) server,</strong> hosted on Microsoft Azure in India. Your browser contacts
			it when you join a room or call, so it sees your IP address then. If a direct connection isn't possible,
			it passes the traffic on: it sees who connects by IP address, when and how much, but not the content,
			which is encrypted, nor which account it is. It may keep technical logs with IP addresses and times.
		</li>
		<li>
			<strong>GitHub</strong> hosts the desktop and Android apps. The desktop app asks GitHub for updates,
			so GitHub sees your IP address.
		</li>
	</ul>
	<p>We don't sell your data or give it to anyone else, unless the law makes us.</p>

	<h2>Limits against abuse</h2>
	<p>
		To stop spam and password guessing we count things like sign-in tries per account, email address
		and IP address. These counters are deleted within about a day. Admins' actions, such as deleting
		an account, are logged with the account's internal number and sometimes its username. That log
		has no end date.
	</p>

	<h2>Cookies and your browser's storage</h2>
	<p>We use only what Burble needs to work, nothing for tracking:</p>
	<ul>
		<li>
			Cookies: one that keeps you signed in (about 30 days after your last use), and short-lived
			ones for signing in with Google (minutes), confirming your email (1 day) and returning you to
			the page you wanted (1 hour). The Android app sets one that says it's the app (400 days).
		</li>
		<li>
			In your browser's own storage: light or dark, sounds, notifications on or off, the last room
			you were in, announcements you closed, and scroll positions. It stays on your device until you
			clear it.
		</li>
	</ul>

	<h2>Deleting your account</h2>
	<p>
		You can do it yourself: <a href={resolve('/settings')}>Settings</a>, Delete account. This
		deletes your account, profile and picture, all your direct messages and photos (for your friends
		too, and hidden ones from ended chats), friends, block list, open rooms, signed-in devices and
		notification addresses right away. What stays is listed above: reports, the admin log, your
		blocked username for 30 days and the counters for about a day.
	</p>
	<p>
		If you signed up with an email address but never confirmed it, we still have the name and
		address you entered. You can't sign in to delete them, so write to us.
	</p>

	<h2>Your choices</h2>
	<p>
		You can change your username, picture and password in Settings. Depending on where you live, the
		law may also give you the right to a copy of your data, to have it corrected or deleted, or to
		complain to a data protection authority. Write to us and we'll help.
	</p>
	<p>
		Burble is not for anyone under {MIN_AGE}. If you are younger than the age at which the law where
		you live lets you agree to this on your own (up to 16 in some EU countries), a parent or
		guardian must agree.
	</p>

	<h2>Changes and contact</h2>
	<p>
		If this page changes, the date at the top changes too. For big changes we'll show a notice in
		Burble.
	</p>
	<LegalContact />
</LegalPage>
