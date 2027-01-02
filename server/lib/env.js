/**
 * Env-var number parsing shared by the Node config (server/config.js) and
 * the Netlify Function (netlify/functions/api.mjs), so both hosts read the
 * same names with the same defaults.
 */

/** Number(env[name]) or `dflt` when unset/unparseable/zero (matches the old `Number(...) || dflt`). */
function envNumber(name, dflt) {
  return Number(process.env[name]) || dflt;
}

/** Number(env[name]) when it is a positive number, else null (unset means "not configured"). */
function positiveNumberOrNull(name) {
  const n = Number(process.env[name]);
  return n > 0 ? n : null;
}

export { envNumber, positiveNumberOrNull };
