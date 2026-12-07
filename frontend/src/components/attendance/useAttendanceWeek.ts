'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { attendanceApi, ApiRequestError, type AttendanceWeek } from '@/lib/api';

export const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

type Cell = { is_in: boolean; ot_hours: number };
const key = (crewId: string, date: string) => `${crewId}|${date}`;

/**
 * Loads one week of attendance and saves taps straight away (online only — Warren 5 Dec).
 * Each tap updates the screen instantly. If a save fails, that cell goes back to the last value the
 * server confirmed (only the newest tap for a cell decides, so out-of-order replies can't undo a later tap).
 */
export function useAttendanceWeek(params: { weekEnding?: string; productionId?: string; department?: string; enabled?: boolean }) {
  const { weekEnding, productionId, department, enabled = true } = params;
  const [week, setWeek] = useState<AttendanceWeek | null>(null);
  const [loadError, setLoadError] = useState<{ message: string; code?: string } | null>(null);
  const requestKey = `${weekEnding ?? ''}|${productionId ?? ''}|${department ?? ''}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const pending = useRef(0);
  const seq = useRef(new Map<string, number>());
  const confirmed = useRef(new Map<string, Cell>());

  // Fetch in a promise chain (state only set when the reply lands); `tick` forces a refresh.
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(t => t + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    attendanceApi.week({ week_ending: weekEnding, production_id: productionId, department })
      .then(w => {
        if (cancelled) return;
        confirmed.current = new Map(w.crew.flatMap(c => c.days.map(d => [key(c.id, d.date), { is_in: d.is_in, ot_hours: d.ot_hours }] as const)));
        setWeek(w);
        setLoadError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiRequestError
          ? { message: err.message, code: err.body.code as string | undefined }
          : { message: 'Could not load — check the connection.' });
        setLoadedKey(requestKey);
      });
    return () => { cancelled = true; };
  }, [enabled, weekEnding, productionId, department, requestKey, tick]);

  // Pick up office corrections when the tablet comes back to this screen.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible' && pending.current === 0) reload(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [reload]);

  const setCell = useCallback((crewId: string, date: string, cell: Cell) => {
    setWeek(w => w && ({ ...w, crew: w.crew.map(c => c.id !== crewId ? c : { ...c, days: c.days.map(d => d.date === date ? { ...d, ...cell } : d) }) }));
  }, []);

  const save = useCallback(async (crewId: string, date: string, next: Cell) => {
    if (!week) return;
    const k = key(crewId, date);
    const mySeq = (seq.current.get(k) || 0) + 1;
    seq.current.set(k, mySeq);
    setCell(crewId, date, next);
    pending.current++;
    setSaveState('saving');
    setSaveError('');
    try {
      const res = await attendanceApi.save(crewId, date, { ...next, production_id: week.is_hod ? undefined : week.production.id });
      if (seq.current.get(k) === mySeq) confirmed.current.set(k, { is_in: res.record.is_in, ot_hours: res.record.ot_hours });
      pending.current--;
      if (pending.current === 0) setSaveState('saved');
    } catch (err) {
      pending.current--;
      if (seq.current.get(k) === mySeq) setCell(crewId, date, confirmed.current.get(k) || { is_in: false, ot_hours: 0 });
      setSaveState('error');
      setSaveError(err instanceof ApiRequestError ? err.message : 'Not saved — check the connection and tap again.');
    }
  }, [week, setCell]);

  const loading = enabled && loadedKey !== requestKey;
  return { week, loading, loadError, saveState, saveError, save, reload };
}
