import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { request } from './api';

export type AttentionItem = { kind: 'approval' | 'health'; workflow_id: string; name: string; message: string; status?: string; execution_id?: string; expires_in_seconds?: number; expiring_soon?: boolean };
type Attention = { count: number; items: AttentionItem[] };
type RuntimeHealth = {
  mode: 'inline' | 'queue';
  scheduler: { status: string; last_checked: string | null };
  worker: { status: string; active: number; last_checked: string | null };
};

const statusWord: Record<string, string> = { failing: 'Failing', worse: 'Failing more than usual', slower: 'Slower than usual' };
const runtimeWord: Record<string, string> = { healthy: 'Running', starting: 'Starting', stale: 'No recent check', off: 'Off', not_required: 'Not needed', unavailable: 'No active worker', degraded: 'Maintenance issue' };

function expiryText(seconds: number): string {
  if (seconds <= 0) return 'Timeout is due; waiting for the runtime to process it';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `Expires in ${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `Expires in ${hours} hr`;
  return `Expires in ${Math.ceil(hours / 24)} days`;
}

function checkedText(value: string | null, label: string): string {
  return value ? `${label}: ${new Date(value).toLocaleString()}` : 'No check recorded yet';
}

/** Shows approval and workflow attention alongside local scheduler and worker health. */
export function AttentionBell({ refreshKey, onOpenWorkflow, onOpenRuns }: { refreshKey: number; onOpenWorkflow: (id: string) => void; onOpenRuns: () => void }) {
  const [data, setData] = useState<Attention>({ count: 0, items: [] });
  const [runtime, setRuntime] = useState<RuntimeHealth | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    const load = () => request<Attention>('/api/attention').then(d => { if (!stale) setData(d); }).catch(() => { /* the bell just stays as it was */ });
    const loadRuntime = () => request<RuntimeHealth>('/api/queue').then(d => { if (!stale) setRuntime(d); }).catch(() => { if (!stale) setRuntime(null); });
    void load();
    void loadRuntime();
    const t = window.setInterval(() => { load(); loadRuntime(); }, 60000);
    return () => { stale = true; window.clearInterval(t); };
  }, [refreshKey]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div className="attention" ref={box}>
      <button className="icon-button" data-testid="attention-bell" aria-label={data.count ? `${data.count} things need attention` : 'Nothing needs attention'} aria-expanded={open} title="What needs attention" onClick={() => setOpen(o => !o)}>
        <Bell size={17} />{data.count > 0 && <span className="attention-count" data-testid="attention-count">{data.count > 99 ? '99+' : data.count}</span>}
      </button>
      {open && (
        <div className="attention-menu" data-testid="attention-menu" role="dialog" aria-label="Needs attention">
          <div className="attention-runtime" data-testid="runtime-health">
            <strong>Runtime health</strong>
            {runtime ? <>
              <span><b>Scheduler</b><em className={`runtime-status ${runtime.scheduler.status}`}>{runtimeWord[runtime.scheduler.status] ?? runtime.scheduler.status}</em></span>
              {runtime.scheduler.status !== 'off' && <small className="muted">{checkedText(runtime.scheduler.last_checked, 'Last successful check')}</small>}
              {runtime.mode === 'queue' && <>
                <span><b>Queue workers</b><em className={`runtime-status ${runtime.worker.status}`}>{runtime.worker.status === 'healthy' ? `${runtime.worker.active} active` : runtimeWord[runtime.worker.status] ?? runtime.worker.status}</em></span>
                <small className="muted">{checkedText(runtime.worker.last_checked, 'Last heartbeat')}</small>
              </>}
            </> : <small className="muted">Runtime status unavailable</small>}
          </div>
          {data.items.length === 0 && <p className="hint" data-testid="attention-empty" style={{ margin: 0 }}>Nothing needs attention. No run is waiting for an answer and no workflow is failing.</p>}
          {data.items.map((i, n) => (
            <button key={n} className="attention-item" data-testid="attention-item" onClick={() => { setOpen(false); if (i.kind === 'approval') onOpenRuns(); else onOpenWorkflow(i.workflow_id); }}>
              <strong>{i.name}</strong>
              <span className={'attention-tag ' + (i.kind === 'approval' ? (i.expiring_soon ? 'expiring' : 'ask') : i.status)}>{i.kind === 'approval' ? (i.expiring_soon ? 'Expiring soon' : 'Needs an answer') : statusWord[i.status ?? ''] ?? i.status}</span>
              <small className="muted">{i.message}</small>
              {i.kind === 'approval' && i.expires_in_seconds !== undefined && <small className="muted">{expiryText(i.expires_in_seconds)}</small>}
            </button>
          ))}
          {data.items.length > 0 && <small className="muted">Attention items use stored runs. Runtime status refreshes once a minute. Push reminders are optional in Settings.</small>}
        </div>
      )}
    </div>
  );
}
