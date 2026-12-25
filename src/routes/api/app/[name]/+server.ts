import { appCall } from '#lib/server/app-api.ts';

/** The native apps' API (see #lib/server/app-api.ts). */
export const POST = ({ params }) => appCall(params.name);
