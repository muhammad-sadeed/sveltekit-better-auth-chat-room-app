/** The message of a failed remote function (`error(status, message)` on the server), else `fallback`. */
export const errorMessage = (e: unknown, fallback = 'Something went wrong') =>
	(e as { body?: { message?: string } })?.body?.message ?? fallback;
