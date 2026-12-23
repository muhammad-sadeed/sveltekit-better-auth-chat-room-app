/** Public pages, also for signed-out visitors and during maintenance: no user data on them. */
export const LEGAL_PAGES = ['/privacy', '/terms'];

/** Change it whenever the text of either page changes in substance. */
export const LEGAL_UPDATED = '23 December 2026';

/**
 * Owner's decision. Some EU countries let people agree without a parent only from a higher age, up to
 * 16: both pages say that a parent or guardian must agree then.
 */
export const MIN_AGE = 13;

/** Where people can write about privacy, e.g. when they can't sign in. Forwarded by ImprovMX. */
export const CONTACT_EMAIL = 'contact@mail.burble.runs-on.dev';
/** Who runs Burble: name and country, as it should read after "Who runs Burble:". */
export const OPERATOR = 'Sadeed, Pakistan';
