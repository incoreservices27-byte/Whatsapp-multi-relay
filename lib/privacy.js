// Numbers hidden from AI. Set by the owner in Vercel (Project → Settings → Environment Variables →
// PRIVATE_NUMBERS, numbers separated by commas, e.g. "+92 300 1234567, 923331112222"), so nobody at a PC can change it: not in the app, not in its
// files. Claude never sees these WhatsApp numbers: they are left out of every answer and every command for them is
// refused as if the number did not exist.
//
// The app never sends phone numbers here: it sends a fingerprint of each WhatsApp number's own phone number, read
// from WhatsApp itself (so renaming a number in the app changes nothing). A number whose own phone number is not
// known yet (still loading, logged out) counts as hidden while the list is in use: when in doubt, hide.

import { sha256 } from './util.js';

const digitsOf = (s) => String(s || '').replace(/\D/g, '').replace(/^00/, '');

export const selfHash = (digits) => sha256('wam-private:' + digitsOf(digits));

/** The hidden numbers' fingerprints (empty when nothing is hidden). Read on every call: no redeploy cache issues. */
export function privateHashes() {
  const list = String(process.env.PRIVATE_NUMBERS || '').split(/[,;\n]+/).map(digitsOf).filter((d) => d.length >= 8);
  return new Set(list.map(selfHash));
}

/** True when this account (as the app reports it) must be hidden from AI. */
export function isHidden(account, hashes = privateHashes()) {
  if (hashes.size === 0) return false;
  const h = account && typeof account.self_hash === 'string' ? account.self_hash : '';
  return !h || hashes.has(h);
}

/**
 * Sent to the app in place of the whole list: while numbers are hidden the app's list is never empty (so the app keeps
 * treating numbers it does not know yet as hidden), but it only holds the fingerprints of that PC's own hidden numbers.
 */
export const PRIVACY_SENTINEL = 'hidden-numbers-on';

/** The minimum app version that understands hidden numbers. Older apps get no access while numbers are hidden. */
export const PRIVACY_CAPABILITY = 'privacy_v1';
