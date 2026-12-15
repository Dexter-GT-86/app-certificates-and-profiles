const TOKEN_STORAGE_KEY = 'certificate-console.actorToken';

export function loadStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function storeToken(token) {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    /* storage may be disabled; the in-memory selection still works */
  }
}

export class ApiError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function request(path, { token, method = 'GET', body, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal,
      headers: {
        'X-Actor-Token': token || '',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the server. Check that it is still running, then retry.');
  }

  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(payload?.error?.message || `Request failed with status ${response.status}.`, {
      status: response.status,
      code: payload?.error?.code,
    });
  }
  return response;
}

export const getJSON = async (path, options) => (await request(path, options)).json();

export function certificateQuery({ search, sort, dir, page, pageSize }) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  params.set('sort', sort);
  params.set('dir', dir);
  params.set('page', String(page));
  if (pageSize) params.set('pageSize', String(pageSize));
  return params.toString();
}

export async function downloadExport({ token, search, sort, dir }) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  params.set('sort', sort);
  params.set('dir', dir);
  const started = performance.now();
  const response = await request(`/export.csv?${params.toString()}`, { token });
  const rows = Number.parseInt(response.headers.get('X-Total-Rows') || '0', 10);
  const blob = await response.blob();
  const elapsedMs = Math.round(performance.now() - started);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  link.href = url;
  link.download = `certificates-${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return { rows, elapsedMs, bytes: blob.size };
}
