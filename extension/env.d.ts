// Variables WXT exposes from extension/.env (only WXT_ and VITE_ prefixes).
interface ImportMetaEnv {
  /** The backend's base URL; defaults to http://localhost:8000. */
  readonly WXT_BACKEND_URL?: string;
}
