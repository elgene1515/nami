// Where the API runs. Set VITE_API_URL in apps/web/.env to change it
// (see .env.example); the value is built into the page, so never a secret.
export const API_URL: string =
    (import.meta.env.VITE_API_URL as string | undefined)?.trim() ||
    (import.meta.env.PROD ? window.location.origin : 'http://127.0.0.1:8787');
