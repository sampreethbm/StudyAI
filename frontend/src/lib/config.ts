/**
 * Runtime configuration. `NEXT_PUBLIC_*` values are inlined at build time,
 * so they must be set before `next build` (see render.yaml and frontend/Dockerfile).
 */
function normalizeApiUrl(raw: string | undefined): string {
  const value = (raw ?? "http://localhost:8000").trim().replace(/\/+$/, "");
  if (!value) return "http://localhost:8000";
  // Render's `fromService` `host` property omits the scheme; default bare hosts to https.
  if (!/^https?:\/\//i.test(value)) {
    return `https://${value}`;
  }
  return value;
}

export const config = {
  apiUrl: normalizeApiUrl(process.env.NEXT_PUBLIC_API_URL),
  maxUploadMb: Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50),
  /** How often to poll processing documents for status updates. */
  pollIntervalMs: 1500,
} as const;

export const API_BASE = `${config.apiUrl}/api/v1`;

export const ACCEPTED_FILE_TYPES = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
} as const;
