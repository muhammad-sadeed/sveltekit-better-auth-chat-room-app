/**
 * The page a signed-out visitor asked for, kept in a cookie so sign-in (password, Google, or sign-up
 * via /verify and /welcome, which all end at `/`) can return there.
 */
export const AFTER_LOGIN = 'after_login';

// The cookie comes back from the browser: only these exact in-app paths, or it's an open redirect.
const PATH = /^\/(room\/[A-Za-z0-9]{1,20}|dm\/[A-Za-z0-9_]{1,20}|friends|settings)$/;

export const returnPath = (v: string | undefined) => (v && PATH.test(v) ? v : null);
