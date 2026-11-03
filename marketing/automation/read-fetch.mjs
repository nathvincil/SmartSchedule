import { lookup, resolve4, resolve6 } from 'node:dns';
import { request } from 'node:https';

const dnsErrors = new Set(['ENOTFOUND', 'EAI_AGAIN']);
const hosts = new Set(['graph.instagram.com', 'graph.facebook.com', 'open.tiktokapis.com']);

// Use the configured DNS servers directly if the OS address lookup fails.
// No public resolver override, stale IP cache, or TLS hostname change is used.
export function createLookup({ lookupImpl = lookup, resolve4Impl = resolve4, resolve6Impl = resolve6 } = {}) {
  return (hostname, options, callback) => {
    lookupImpl(hostname, options, (error, address, family) => {
      if (!error || !dnsErrors.has(error.code)) return callback(error, address, family);
      const requested = typeof options === 'number' ? options : options?.family;
      const families = requested === 6 ? [6] : requested === 4 ? [4] : [4, 6];
      const results = []; let pending = families.length;
      for (const nextFamily of families) {
        const resolve = nextFamily === 4 ? resolve4Impl : resolve6Impl;
        resolve(hostname, (resolveError, addresses) => {
          if (!resolveError) results.push(...addresses.map(address => ({ address, family: nextFamily })));
          if (--pending) return;
          results.sort((a, b) => a.family - b.family);
          if (!results.length) return callback(error);
          if (options?.all) return callback(null, results);
          callback(null, results[0].address, results[0].family);
        });
      }
    });
  };
}

export function createReadFetch({ fetchImpl = fetch, requestImpl = request, lookupImpl = createLookup() } = {}) {
  return async (input, { allowDnsFallback = false, ...options } = {}) => {
    try { return await fetchImpl(input, options); }
    catch (error) {
      const url = new URL(input);
      // Only the provider's explicitly read-only operations may use this path.
      if (!allowDnsFallback || !dnsErrors.has(error.cause?.code) || url.protocol !== 'https:' || !hosts.has(url.hostname)) throw error;
      options.signal?.throwIfAborted();
      return new Promise((resolve, reject) => {
        const req = requestImpl(url, {
          method: options.method || 'GET', headers: options.headers,
          signal: options.signal, lookup: lookupImpl,
          // Keep the original hostname for SNI and certificate verification.
          rejectUnauthorized: true,
        }, response => {
          const chunks = []; let size = 0;
          response.on('data', chunk => {
            size += chunk.length;
            if (size > 8 * 1024 * 1024) { response.destroy(new Error('Platform read exceeded response limit.')); return; }
            chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () => {
            if (response.statusCode >= 300 && response.statusCode < 400) { reject(new Error('Platform read redirect rejected.')); return; }
            const headers = new Headers();
            for (const [name, value] of Object.entries(response.headers)) {
              if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
            }
            resolve(new Response([204, 205, 304].includes(response.statusCode) ? null : Buffer.concat(chunks), { status: response.statusCode, headers }));
          });
        });
        req.on('error', reject);
        req.end(options.body);
      });
    }
  };
}

export const readFetch = createReadFetch();
