/**
 * Resolves the API base URL for browser requests.
 * When served via the local/AI Studio preview server, requests must use
 * same-origin relative paths (/api/*) so they flow through the server-side
 * Cloudflare proxy without triggering browser CORS blocks.
 */
export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.run.app') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.google.com') ||
      host.endsWith('.goog')
    ) {
      return '';
    }
  }
  return configured;
}
