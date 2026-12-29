import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  clearToken,
  fetchDashboardData,
  runAction,
  getSavedToken,
  login,
  saveToken,
} from './api';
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
import { Manage } from './Manage';

type TabKey = 'bookings' | 'history' | 'calls' | 'handoffs' | 'callbacks' | 'repairs' | 'services' | 'waitlist';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    confirmed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    transferred: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    rescheduled: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    requested: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    callback_saved: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    cancelled: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };
  const cls = styles[status] ?? 'bg-slate-700/40 text-slate-300 border-slate-600/40';
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}>
      {status.replace('_', ' ')}
    </span>
  );
}

export function App() {
  const [token, setToken] = useState<string | null>(() => getSavedToken());
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [selectedBusiness, setSelectedBusiness] = useState('');
  const [activeTab, setActiveTab] = useState<TabKey>('bookings');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [businesses, setBusinesses] = useState<BusinessItem[]>([]);
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [history, setHistory] = useState<BookingHistoryItem[]>([]);
  const [calls, setCalls] = useState<CallItem[]>([]);
  const [handoffs, setHandoffs] = useState<HandoffItem[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [callbacks, setCallbacks] = useState<CallbackItem[]>([]);
  const [repairs, setRepairs] = useState<RepairItem[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistItem[]>([]);

  const loadData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchDashboardData(token, selectedBusiness);
      setBusinesses(data.businesses);
      setBookings(data.bookings);
      setHistory(data.history);
      setCalls(data.calls);
      setHandoffs(data.handoffs);
      setHealth(data.health);
      setStats(data.stats);
      setCallbacks(data.callbacks);
      setRepairs(data.repairs);
      setWaitlist(data.waitlist);
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        setToken(null);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load data');
      }
    } finally {
      setLoading(false);
    }
  }, [token, selectedBusiness]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!token || !autoRefresh) return;
    const id = setInterval(() => {
      void loadData();
    }, health?.activeCalls ? 3000 : 15000);
    return () => clearInterval(id);
  }, [token, autoRefresh, loadData, health?.activeCalls]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setSigningIn(true);
    setAuthError('');
    try {
      const res = await login(username.trim(), password);
      saveToken(res.token);
      setToken(res.token);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSigningIn(false);
    }
  }

  function act(path: string) {
    if (!token) return;
    setError('');
    runAction(token, path)
      .then(() => loadData())
      .catch((err: Error) => setError(err.message));
  }

  function handleLogout() {
    clearToken();
    setToken(null);
  }

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl backdrop-blur">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 text-lg font-bold text-indigo-300 border border-indigo-500/30">
              CP
            </div>
            <div>
              <h1 className="text-xl font-semibold text-white">CallPilot AI</h1>
              <p className="text-xs text-slate-400">Multilingual Voice Receptionist Dashboard</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                autoComplete="username"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                placeholder="Enter dashboard password"
                autoComplete="current-password"
                required
              />
            </div>
            {authError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={signingIn}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {signingIn ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/20 text-sm font-bold text-indigo-300 border border-indigo-500/30">
              CP
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight text-white">CallPilot AI</h1>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className={`inline-block h-2 w-2 rounded-full ${health?.status === 'ok' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                <span>{health?.storeType === 'mysql' ? 'MySQL Live' : 'In-Memory'}</span>
                <span>•</span>
                <span>{health?.llmEnabled ? health.llmModel ?? 'Gemini' : 'Fallback Mode'}</span>
                {typeof health?.activeCalls === 'number' && (
                  <>
                    <span>•</span>
                    <span>{health.activeCalls} active calls</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedBusiness}
              onChange={(e) => setSelectedBusiness(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white outline-none focus:border-indigo-500"
            >
              <option value="">All Businesses</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900 text-indigo-500"
              />
              Auto-refresh
            </label>

            <button
              onClick={() => void loadData()}
              disabled={loading}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>

            <button
              onClick={handleLogout}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6 space-y-6">
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ['Total Calls', stats?.totalCalls],
              ['Completed Calls', stats?.completedCalls],
              ['Upcoming Appointments', stats?.upcomingBookings],
              ['All Bookings', stats?.totalBookings],
              ['Pending Callbacks', stats?.pendingCallbacks],
              ['Calls Outside Business Hours', stats?.afterHoursCalls],
              ['Value of Bookings (Rs)', stats?.bookedValueInr.toLocaleString('en-IN')],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">{label}</p>
              <p className="mt-1 text-2xl font-semibold text-white">{value ?? '—'}</p>
            </div>
          ))}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
          <div className="flex flex-wrap gap-1 border-b border-slate-800 px-4 pt-3">
            {(
              [
                ['bookings', `Bookings (${bookings.length})`],
                ['history', `History (${history.length})`],
                ['calls', `Call Logs (${calls.length})`],
                ['handoffs', `Handoffs (${handoffs.length})`],
                ['callbacks', `Callbacks (${callbacks.length})`],
                ['repairs', `Repairs (${repairs.length})`],
                ['services', 'Services & Prices'],
                ['waitlist', `Waitlist (${waitlist.length})`],
              ] as Array<[TabKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActiveTab(key)}
                className={`rounded-t-lg border-b-2 px-4 py-2 text-sm font-medium transition ${
                  activeTab === key
                    ? 'border-indigo-500 text-indigo-300 bg-slate-900'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            {(activeTab === 'callbacks' || activeTab === 'repairs' || activeTab === 'services' || activeTab === 'waitlist') && (
              <Manage
                tab={activeTab}
                token={token}
                businesses={businesses}
                callbacks={callbacks}
                repairs={repairs}
                waitlist={waitlist}
                onChanged={() => void loadData()}
                onError={setError}
              />
            )}

            {activeTab === 'bookings' && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Business</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Appointment</th>
                    <th className="px-4 py-3">Price</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {bookings.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No bookings yet. Place a call or run a booking test to see records here.
                      </td>
                    </tr>
                  )}
                  {bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-medium text-white">{b.businessName ?? b.businessId}</td>
                      <td className="px-4 py-3">
                        <div className="text-slate-100">{b.customerName}</div>
                        <div className="text-xs text-slate-400">{b.callerPhone}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{b.serviceName} ({b.durationMinutes}m)</td>
                      <td className="px-4 py-3 text-slate-300">{formatDateTime(b.startsAt)}</td>
                      <td className="px-4 py-3 text-slate-300">Rs {b.priceInr}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={b.status} />
                        {b.status === 'confirmed' && new Date(b.startsAt) > new Date() && (
                          <button className="ml-2 text-xs text-indigo-300 hover:underline" onClick={() => act(`bookings/${b.id}/remind`)}>
                            Remind by call
                          </button>
                        )}
                        {b.status === 'confirmed' && (
                          <button
                            className="ml-2 text-xs text-rose-300 hover:underline"
                            onClick={() => window.confirm(`Cancel ${b.customerName}'s appointment?`) && act(`bookings/${b.id}/cancel`)}
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'history' && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Business</th>
                    <th className="px-4 py-3">Booking ID</th>
                    <th className="px-4 py-3">Previous Details</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Changed At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {history.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No reschedules or cancellations recorded yet.
                      </td>
                    </tr>
                  )}
                  {history.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 text-white">{h.businessName ?? h.businessId}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-400">{h.bookingId}</td>
                      <td className="px-4 py-3 text-slate-300">
                        {h.oldBookingData?.serviceName ?? '—'} • {h.oldBookingData?.date ?? ''} {h.oldBookingData?.time ?? ''}
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={h.reason} /></td>
                      <td className="px-4 py-3 text-slate-400">{formatDateTime(h.changedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'calls' && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Business</th>
                    <th className="px-4 py-3">Caller</th>
                    <th className="px-4 py-3">Language</th>
                    <th className="px-4 py-3">Conversation</th>
                    <th className="px-4 py-3">Started</th>
                    <th className="px-4 py-3">Ended</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {calls.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No calls recorded yet.
                      </td>
                    </tr>
                  )}
                  {calls.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 text-white">{c.businessName ?? c.businessId}</td>
                      <td className="px-4 py-3 text-slate-300">{c.callerPhone ?? '—'}</td>
                      <td className="px-4 py-3 uppercase text-xs text-indigo-300">{c.language}</td>
                      <td className="max-w-md px-4 py-3 text-slate-400">
                        {c.summary ? (
                          <details>
                            <summary className="cursor-pointer text-indigo-300">View conversation</summary>
                            <div className="mt-2 whitespace-pre-line text-slate-300">{c.summary}</div>
                            {c.insight ? (
                              <div className="mt-2 text-amber-200">{c.insight}</div>
                            ) : (
                              <button className="mt-2 text-xs text-indigo-300 hover:underline" onClick={() => act(`calls/${c.id}/summarise`)}>
                                Summarise
                              </button>
                            )}
                          </details>
                        ) : (
                          '—'
                        )}
                        {c.rating ? <div className="text-amber-300">{'★'.repeat(c.rating)}</div> : null}
                      </td>
                      <td className="px-4 py-3 text-slate-400">{formatDateTime(c.startedAt)}</td>
                      <td className="px-4 py-3 text-slate-400">{formatDateTime(c.endedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'handoffs' && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Business</th>
                    <th className="px-4 py-3">Caller</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Summary</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {handoffs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No human handoffs or callback requests yet.
                      </td>
                    </tr>
                  )}
                  {handoffs.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 text-white">{h.businessName ?? h.businessId}</td>
                      <td className="px-4 py-3 text-slate-300">{h.callerPhone ?? '—'}</td>
                      <td className="px-4 py-3 text-slate-200">{h.reason}</td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-400">{h.summary}</td>
                      <td className="px-4 py-3"><StatusBadge status={h.status} /></td>
                      <td className="px-4 py-3 text-slate-400">{formatDateTime(h.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
export default App;
