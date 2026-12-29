import type {
  BookingHistoryItem,
  BookingItem,
  BusinessItem,
  CallItem,
  HandoffItem,
  HealthStatus,
  Stats,
  CallbackItem,
  RepairItem,
  WaitlistItem,
} from './types';

const TOKEN_KEY = 'callpilot_dashboard_token';

export function getSavedToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function saveToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearToken();
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) {
    throw new Error(`Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function login(
  username: string,
  password: string,
): Promise<{ token: string; username: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Invalid credentials');
  }
  return (await res.json()) as { token: string; username: string };
}

export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch('/health');
  if (!res.ok) {
    throw new Error('Health check failed');
  }
  return (await res.json()) as HealthStatus;
}

export async function updateRecord(token: string, path: string, body: object): Promise<void> {
  const res = await fetch(`/api/${path}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Update failed (${res.status})`);
}

export async function runAction(token: string, path: string): Promise<void> {
  const res = await fetch(`/api/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Action failed (${res.status})`);
  }
}

export async function fetchDashboardData(token: string, businessId: string) {
  const qs = businessId ? `?businessId=${encodeURIComponent(businessId)}` : '';
  const [biz, bookings, history, calls, handoffs, health, stats, callbacks, repairs, waitlist] = await Promise.all([
    apiFetch<{ businesses: BusinessItem[] }>('/api/businesses', token),
    apiFetch<{ bookings: BookingItem[] }>(`/api/bookings${qs}`, token),
    apiFetch<{ history: BookingHistoryItem[] }>(`/api/booking-history${qs}`, token),
    apiFetch<{ calls: CallItem[] }>(`/api/calls${qs}`, token),
    apiFetch<{ handoffs: HandoffItem[] }>(`/api/handoffs${qs}`, token),
    fetchHealth().catch(() => null),
    apiFetch<Stats>(`/api/stats${qs}`, token),
    apiFetch<{ callbacks: CallbackItem[] }>(`/api/callbacks${qs}`, token),
    apiFetch<{ repairs: RepairItem[] }>(`/api/repairs${qs}`, token),
    apiFetch<{ waitlist: WaitlistItem[] }>(`/api/waitlist${qs}`, token),
  ]);

  return {
    businesses: biz.businesses,
    bookings: bookings.bookings,
    history: history.history,
    calls: calls.calls,
    handoffs: handoffs.handoffs,
    health,
    stats,
    callbacks: callbacks.callbacks,
    repairs: repairs.repairs,
    waitlist: waitlist.waitlist,
  };
}
