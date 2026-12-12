export const feedLimit = 8 * 1024 * 1024;
export const audioLimit = 512 * 1024 * 1024;
export const requestLimit = 16 * 1024;

export const relayResponseHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "sandbox; default-src 'none'",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
} as const;
