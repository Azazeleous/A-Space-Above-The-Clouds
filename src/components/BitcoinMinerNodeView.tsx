import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { getFirebaseIdToken } from '../utils/googleAuth';

interface MinerJob {
  id: string;
  operation: string;
  network: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  nodeId: string | null;
  result: Record<string, unknown> | null;
}

interface MinerStatus {
  service: string;
  controlPlane: string;
  operator: { email: string; uid: string };
  agentConfigured: boolean;
  agentConnected: boolean;
  agent: {
    nodeId: string;
    platform: string;
    pythonVersion: string;
    agentVersion: string;
    receivedAt: string;
  } | null;
  activeJob: MinerJob | null;
  recentJobs: MinerJob[];
  lastNodeError: string | null;
  policy: {
    enabled: boolean;
    allowedOperation: string;
    network: string;
    nonceScanningEnabled: boolean;
    blockSubmissionEnabled: boolean;
    walletKeyAccess: boolean;
  };
}

async function minerFetch<T>(route: string, method = 'GET'): Promise<T> {
  const token = await getFirebaseIdToken();
  if (!token) throw new Error('Sign in with the authorized Google account first.');
  const response = await fetch(route, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' ? { body: '{}' } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((data as { error?: string }).error || 'Miner node request failed (' + response.status + ').');
  }
  return data as T;
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-slate-900">{value}</div>
      {detail ? <div className="mt-1 text-xs text-slate-500">{detail}</div> : null}
    </div>
  );
}

export const BitcoinMinerNodeView: React.FC<{ operatorName: string }> = ({ operatorName }) => {
  const [status, setStatus] = useState<MinerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await minerFetch<MinerStatus>('/api/miner/status');
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load miner status.');
    } finally {
      setBusy(false);
    }
  }, []);

  const requestAudit = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await minerFetch<{ accepted: boolean; job: MinerJob }>(
        '/api/miner/jobs/mainnet-audit',
        'POST'
      );
      setNotice('Mainnet template audit queued: ' + response.job.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to queue the mainnet audit.');
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const latestJob = status?.recentJobs?.[0] || null;
  const latestAudit = latestJob?.result as Record<string, unknown> | null;
  const checks = latestAudit?.checks as Record<string, boolean> | undefined;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-700">
            <Cpu className="h-4 w-4" /> Nexus / Bitcoin Core
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">Authenticated Miner Node</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            Forensics Lab control plane for a separately hosted Bitcoin Core node agent. The first milestone
            requests a live mainnet getblocktemplate audit and verifies transaction identifiers, target bits,
            synchronization state, and witness-commitment structure.
          </p>
          <p className="mt-1 text-xs text-slate-500">Operator session: {operatorName}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={'h-4 w-4 ' + (busy ? 'animate-spin' : '')} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => void requestAudit()}
            disabled={busy || !status?.agentConnected}
            className="inline-flex items-center gap-2 rounded-md bg-cyan-700 px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-4 w-4" /> Run Mainnet Audit
          </button>
        </div>
      </div>

      {error ? (
        <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      ) : null}
      {notice ? <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Control plane" value={status?.controlPlane || 'Checking'} detail="Firebase identity + operator allowlist" />
        <Stat label="Miner agent" value={status?.agentConnected ? 'Connected' : 'Offline'} detail={status?.agent?.nodeId || 'Waiting for node heartbeat'} />
        <Stat label="Agent authentication" value={status?.agentConfigured ? 'Configured' : 'Not configured'} detail="HMAC request signatures" />
        <Stat label="Current operation" value={status?.activeJob?.status || 'Idle'} detail={status?.activeJob?.operation || 'No active job'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Activity className="h-4 w-4 text-cyan-700" /> Node telemetry
          </div>
          {status?.agent ? (
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Node ID</dt><dd className="mt-1 break-all font-mono text-slate-800">{status.agent.nodeId}</dd></div>
              <div><dt className="text-xs text-slate-500">Platform</dt><dd className="mt-1 text-slate-800">{status.agent.platform}</dd></div>
              <div><dt className="text-xs text-slate-500">Python</dt><dd className="mt-1 text-slate-800">{status.agent.pythonVersion}</dd></div>
              <div><dt className="text-xs text-slate-500">Agent version</dt><dd className="mt-1 text-slate-800">{status.agent.agentVersion}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Last heartbeat</dt><dd className="mt-1 text-slate-800">{new Date(status.agent.receivedAt).toLocaleString()}</dd></div>
            </dl>
          ) : (
            <p className="mt-3 text-sm text-slate-500">No authenticated node heartbeat has been received yet.</p>
          )}
          {status?.lastNodeError ? <p className="mt-4 rounded bg-rose-50 p-3 text-xs text-rose-700">{status.lastNodeError}</p> : null}
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-700" /> Execution guardrails
          </div>
          <ul className="mt-4 space-y-2 text-sm text-slate-700">
            <li className="flex items-center justify-between"><span>Mainnet template audit</span><span className="font-semibold text-emerald-700">Enabled</span></li>
            <li className="flex items-center justify-between"><span>Nonce scanning</span><span className="font-semibold">Disabled</span></li>
            <li className="flex items-center justify-between"><span>Block submission</span><span className="font-semibold">Disabled</span></li>
            <li className="flex items-center justify-between"><span>Wallet key access</span><span className="font-semibold">None</span></li>
          </ul>
        </section>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Latest mainnet audit</h2>
        {latestJob ? (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{latestJob.status.toUpperCase()}</span>
              <span>·</span><span>{latestJob.id}</span>
              <span>·</span><span>{latestJob.completedAt ? new Date(latestJob.completedAt).toLocaleString() : 'Pending'}</span>
            </div>
            {latestAudit ? (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <Stat label="Chain" value={String(latestAudit.network || '—')} />
                  <Stat label="Template height" value={String(latestAudit.height ?? '—')} />
                  <Stat label="Transactions" value={String(latestAudit.transactionCount ?? '—')} />
                  <Stat label="TXIDs verified" value={String(latestAudit.txidVerified ?? '—')} />
                  <Stat label="WTXIDs verified" value={String(latestAudit.wtxidVerified ?? '—')} />
                  <Stat label="Verification progress" value={typeof latestAudit.verificationProgress === 'number' ? (latestAudit.verificationProgress * 100).toFixed(4) + '%' : '—'} />
                </div>
                {checks ? (
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    {Object.entries(checks).map(([name, passed]) => (
                      <div key={name} className="flex items-center gap-2 rounded bg-slate-50 px-3 py-2 text-xs">
                        {passed ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertTriangle className="h-4 w-4 text-rose-600" />}
                        <span className="text-slate-700">{name.replaceAll('_', ' ')}</span>
                        <span className="ml-auto font-semibold">{passed ? 'PASS' : 'FAIL'}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : <p className="mt-3 text-sm text-slate-500">Audit result has not arrived yet.</p>}
          </>
        ) : (
          <p className="mt-3 text-sm text-slate-500">No audit jobs recorded in this control-plane session.</p>
        )}
      </section>

      <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
        This initial integration is deliberately audit-only. A passing report proves that the connected Bitcoin Core
        node supplied a synchronized mainnet template whose transaction IDs and target metadata passed the checks.
        It does not prove a nonce scan, candidate block, or network-accepted block. The control-plane job queue is
        currently in-memory; the worker's local hash-chained JSONL receipt is the durable first evidence record.
      </div>
    </div>
  );
};
