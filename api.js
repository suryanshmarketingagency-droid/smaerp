import axios from 'axios';

const FALLBACK_PORTS = [5001, 5002, 5003, 5004, 5005];
const localHosts = new Set(['localhost', '127.0.0.1']);
const isLocalHost = localHosts.has(window.location.hostname);
const DEFAULT_API_URL = isLocalHost ? 'http://localhost:5001/api' : `${window.location.origin}/api`;
let activeApiBaseUrl = import.meta.env.VITE_API_URL || DEFAULT_API_URL;

const buildCandidateUrls = () => {
  const candidates = new Set();
  const configuredUrl = (import.meta.env.VITE_API_URL || '').trim();

  if (configuredUrl) candidates.add(configuredUrl.replace(/\/+$/, ''));
  if (!isLocalHost) {
    candidates.add(`${window.location.origin}/api`);
    return [...candidates];
  }

  for (const port of FALLBACK_PORTS) {
    candidates.add(`http://localhost:${port}/api`);
    candidates.add(`http://127.0.0.1:${port}/api`);
  }

  return [...candidates];
};

const resolveApiBaseUrl = async () => {
  const candidates = buildCandidateUrls();

  for (const candidate of candidates) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1000);
      const response = await fetch(`${candidate}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) continue;

      const payload = await response.json().catch(() => null);
      if (payload && payload.status === 'ok') {
        activeApiBaseUrl = candidate;
        return candidate;
      }
    } catch (error) {
      // Ignore unreachable hosts and continue to the next candidate.
    }
  }

  return activeApiBaseUrl;
};

resolveApiBaseUrl();

const api = axios.create({
  baseURL: activeApiBaseUrl
});

api.interceptors.request.use(async (config) => {
  const token = localStorage.getItem('erp_token');
  config.baseURL = activeApiBaseUrl || config.baseURL || DEFAULT_API_URL;

  if (token) {
    config.headers = {
      ...config.headers,
      Authorization: 'Bearer ' + token
    };
  }

  if (!activeApiBaseUrl || activeApiBaseUrl === DEFAULT_API_URL) {
    const discoveredBaseUrl = await resolveApiBaseUrl();
    config.baseURL = discoveredBaseUrl || activeApiBaseUrl || DEFAULT_API_URL;
    activeApiBaseUrl = discoveredBaseUrl || activeApiBaseUrl || DEFAULT_API_URL;
  }

  return config;
});

export default api;
