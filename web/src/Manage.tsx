import { runAction, updateRecord } from './api';
import type { BusinessItem, CallbackItem, RepairItem, WaitlistItem } from './types';

const REPAIR_STATUSES: RepairItem['status'][] = ['received', 'in_progress', 'ready', 'delivered', 'cancelled'];
const control = 'rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-white';

export function Manage(props: {
  tab: 'callbacks' | 'repairs' | 'services' | 'waitlist';
  waitlist: WaitlistItem[];
  token: string;
  businesses: BusinessItem[];
  callbacks: CallbackItem[];
  repairs: RepairItem[];
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const save = (path: string, body: object) =>
    updateRecord(props.token, path, body)
      .then(props.onChanged)
      .catch((err: Error) => props.onError(err.message));

  const rows =
    props.tab === 'waitlist'
      ? props.waitlist.map((w) => (
          <Row key={w.id} title={`${w.businessName} · ${w.customerName} · ${w.callerPhone}`} detail={`Wants ${w.date}`}>
            <span className="text-xs text-slate-300">{w.status}</span>
          </Row>
        ))
      : props.tab === 'callbacks'
      ? props.callbacks.map((c) => (
          <Row key={c.id} title={`${c.businessName} · ${c.callerPhone}`} detail={`${c.reason} · Call: ${c.preferredTime ?? 'any time'}`}>
            <button
              className={control}
              onClick={() => void runAction(props.token, `callbacks/${c.id}/call`).then(props.onChanged).catch((e: Error) => props.onError(e.message))}
            >
              Call back
            </button>
            <button className={control} onClick={() => void save(`callbacks/${c.id}`, { status: c.status === 'done' ? 'pending' : 'done' })}>
              {c.status === 'done' ? 'Done ✓' : 'Mark done'}
            </button>
          </Row>
        ))
      : props.tab === 'repairs'
        ? props.repairs.map((r) => (
            <Row key={r.id} title={`${r.deviceType} · ${r.customerName} · ${r.callerPhone}`} detail={r.issue}>
              <select className={control} value={r.status} onChange={(e) => void save(`repairs/${r.id}`, { status: e.target.value })}>
                {REPAIR_STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replace('_', ' ')}</option>
                ))}
              </select>
            </Row>
          ))
        : props.businesses.flatMap((b) =>
            b.services.map((s) => (
              <Row key={s.id} title={`${s.name} · ${b.name}`} detail={`${s.durationMinutes} minutes · price in Rs`}>
                <input
                  className={`${control} w-28`}
                  type="number"
                  min={0}
                  key={s.priceInr}
                  defaultValue={s.priceInr}
                  onBlur={(e) => {
                    const priceInr = Number(e.target.value);
                    if (e.target.value && priceInr !== s.priceInr) void save(`services/${s.id}`, { priceInr });
                  }}
                />
              </Row>
            )),
          );

  return (
    <ul className="divide-y divide-slate-800/70">
      {rows.length === 0 ? <li className="px-4 py-8 text-center text-slate-500">Nothing here yet.</li> : rows}
    </ul>
  );
}

function Row(props: { title: string; detail: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3">
      <div>
        <div className="text-sm text-slate-100">{props.title}</div>
        <div className="text-xs text-slate-400">{props.detail}</div>
      </div>
      {props.children}
    </li>
  );
}
