// The Vercel version: one function for every route (vercel.json sends all paths here), data in MongoDB.

import { getStore } from '../lib/store.js';
import { route } from '../lib/router.js';

export async function handle(request) {
  return route(request, getStore());
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = handle;
