'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, LogOut, CalendarDays, LayoutGrid, Loader2, CheckCircle2, AlertTriangle, WifiOff, Download, Users, RefreshCw } from 'lucide-react';
import TopBar from '@/components/TopBar';
import { useAuth } from '@/contexts/AuthContext';
import { attendanceApi, productionsApi, type AttendanceCrew, type AttendanceSummary, type Production } from '@/lib/api';
import { useAttendanceWeek, addDays } from '@/components/attendance/useAttendanceWeek';
import { InToggle, OtStepper, WeekGrid, CellSheet, Badge, fullName } from '@/components/attendance/AttendanceControls';

const fmtLong = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmtTime = (s: string | null) => (s ? new Date(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—');

function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return online;
}

function SaveIndicator({ state, error, online }: { state: 'idle' | 'saving' | 'saved' | 'error'; error: string; online: boolean }) {
  if (!online) return <span className="inline-flex items-center gap-1.5 text-red-700 font-semibold"><WifiOff size={16} /> Offline — taps won&apos;t save</span>;
  if (state === 'saving') return <span className="inline-flex items-center gap-1.5 text-slate-500"><Loader2 size={16} className="animate-spin" /> Saving…</span>;
  if (state === 'error') return <span role="alert" className="inline-flex items-center gap-1.5 text-red-700 font-semibold"><AlertTriangle size={16} /> {error}</span>;
  if (state === 'saved') return <span className="inline-flex items-center gap-1.5 text-green-700"><CheckCircle2 size={16} /> All changes saved</span>;
  return null;
}

export default function AttendancePage() {
  const { user } = useAuth();
  if (!user) return null;
  return user.role === 'hod' ? <HodAttendance /> : <OfficeAttendance />;
}

// ─── HOD tablet (Addendum 7 §5–6) ──────────────────────────────────────────────
function HodAttendance() {
  const { logout } = useAuth();
  const online = useOnline();
  const [weekEnding, setWeekEnding] = useState<string | undefined>(undefined);
  const [view, setView] = useState<'day' | 'week'>('day');
  const [day, setDay] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ crewId: string; date: string } | null>(null);
  const { week, loading, loadError, saveState, saveError, save } = useAttendanceWeek({ weekEnding });

  // Default day: today on the current week, otherwise Monday.
  const days = week?.days ?? [];
  const selectedDay = day && days.some(d => d.date === day) ? day : (days.find(d => d.date === week?.today)?.date ?? days[0]?.date ?? null);
  const dayInfo = days.find(d => d.date === selectedDay);
  const isFuture = !!selectedDay && !!week && selectedDay > week.today;

  const go = (n: number) => { if (!week) return; setWeekEnding(addDays(week.week_ending, n * 7)); setDay(null); };
  const cellOf = (c: AttendanceCrew, date: string) => c.days.find(d => d.date === date) || { date, is_in: false, ot_hours: 0 };
  const inCount = week && selectedDay ? week.crew.filter(c => cellOf(c, selectedDay).is_in).length : 0;
  const otTotal = week && selectedDay ? week.crew.reduce((s, c) => s + cellOf(c, selectedDay).ot_hours, 0) : 0;
  const sheetCrew = sheet && week?.crew.find(c => c.id === sheet.crewId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 pb-28">
      <header className="bg-[#302824] text-white px-4 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-bold truncate">{week ? `${week.department} — ${week.production.name}` : 'Attendance'}</p>
          {week?.hod_name && <p className="text-sm text-white/70">{week.hod_name}</p>}
        </div>
        <button type="button" onClick={logout} className="h-12 px-4 rounded-xl bg-white/10 hover:bg-white/20 inline-flex items-center gap-2 font-semibold"><LogOut size={18} /> Log out</button>
      </header>

      {loadError ? (
        <div role="alert" className="m-4 rounded-2xl bg-amber-50 border border-amber-200 p-6 text-amber-900 text-lg">
          {loadError.message}
          {loadError.code !== 'HOD_NOT_CONFIGURED' && <button type="button" onClick={() => location.reload()} className="mt-4 h-12 px-5 rounded-xl bg-white border border-amber-300 font-semibold inline-flex items-center gap-2"><RefreshCw size={18} /> Try again</button>}
        </div>
      ) : !week ? (
        <div className="flex-1 flex items-center justify-center"><Loader2 className="animate-spin text-slate-400" size={32} /></div>
      ) : (
        <main className="p-3 md:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => go(-1)} aria-label="Previous week" className="w-14 h-14 rounded-xl bg-white border border-slate-300 flex items-center justify-center"><ChevronLeft size={26} /></button>
            <div className="text-center">
              <p className="text-xs text-slate-500 uppercase font-semibold">Week commencing</p>
              <p className="text-xl font-bold text-slate-900">{fmtLong(week.week_commencing)}</p>
            </div>
            <button type="button" onClick={() => go(1)} aria-label="Next week" className="w-14 h-14 rounded-xl bg-white border border-slate-300 flex items-center justify-center"><ChevronRight size={26} /></button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-200 p-1">
              {(['day', 'week'] as const).map(v => (
                <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                  className={`h-11 px-4 rounded-lg font-semibold inline-flex items-center gap-2 ${view === v ? 'bg-white shadow text-slate-900' : 'text-slate-600'}`}>
                  {v === 'day' ? <CalendarDays size={18} /> : <LayoutGrid size={18} />} {v === 'day' ? 'Day' : 'Week'}
                </button>
              ))}
            </div>
            <div className="text-sm"><SaveIndicator state={saveState} error={saveError} online={online} /></div>
          </div>

          {view === 'day' ? (
            <>
              <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day">
                {days.map(d => {
                  const any = week.crew.some(c => cellOf(c, d.date).is_in);
                  const active = d.date === selectedDay;
                  return (
                    <button key={d.date} type="button" role="tab" aria-selected={active} onClick={() => setDay(d.date)}
                      className={`relative h-14 rounded-xl text-sm font-semibold ${active ? 'bg-blue-600 text-white' : d.date === week.today ? 'bg-blue-50 text-blue-800 border border-blue-200' : 'bg-white border border-slate-200 text-slate-700'}`}>
                      <div>{d.short}</div><div className="text-xs font-normal">{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</div>
                      {any && <span className={`absolute top-1 right-1 w-2 h-2 rounded-full ${active ? 'bg-white' : 'bg-green-600'}`} aria-label="Has crew in" />}
                    </button>
                  );
                })}
              </div>
              {isFuture && <p className="text-center text-slate-500 py-2">This day hasn&apos;t happened yet.</p>}
              <ul className="space-y-2">
                {week.crew.map(c => {
                  const cell = cellOf(c, selectedDay!);
                  const disabled = !online || isFuture || c.locked;
                  return (
                    <li key={c.id} className={`rounded-2xl border px-3 py-3 flex items-center justify-between gap-3 ${cell.is_in ? 'bg-green-50 border-green-200' : 'bg-white border-slate-200'}`}>
                      <div className="min-w-0">
                        <p className="text-lg font-bold text-slate-900 truncate flex items-center gap-2">{fullName(c)} <Badge badge={c.badge} /></p>
                        <p className="text-sm text-slate-500">{c.crew_number}{c.locked ? ` · verified for payroll${c.days_from === 'timesheet' ? ' (days from the timesheet)' : ''} — ask the office to change` : ''}</p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <InToggle on={cell.is_in} disabled={disabled} label={fullName(c)}
                          onChange={v => save(c.id, selectedDay!, { is_in: v, ot_hours: v ? cell.ot_hours : 0 })} />
                        <OtStepper value={cell.ot_hours} disabled={disabled || !cell.is_in} label={fullName(c)}
                          onChange={v => save(c.id, selectedDay!, { is_in: true, ot_hours: v })} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {!week.crew.length && <p className="p-6 text-center text-slate-500 bg-white rounded-2xl border border-slate-200">No crew on your production for this week yet. Ask the office to add them in TheOffice → Crew.</p>}
            </>
          ) : (
            <WeekGrid week={week} onPick={online ? (c, date) => setSheet({ crewId: c.id, date }) : undefined} />
          )}
          {loading && <p className="text-center text-xs text-slate-400">Refreshing…</p>}
        </main>
      )}

      {week && view === 'day' && dayInfo && (
        <div className="fixed bottom-0 inset-x-0 bg-[#302824] text-white px-4 py-3 flex items-center justify-between gap-3 text-lg">
          <span><strong className="text-2xl">{inCount}</strong> / {week.crew.length} IN · {dayInfo.day}</span>
          <span>OT <strong className={otTotal ? 'text-amber-300' : ''}>{otTotal}h</strong></span>
          <span className="hidden sm:inline text-white/70">{week.department}</span>
        </div>
      )}

      {sheet && sheetCrew && week && (
        <CellSheet crew={sheetCrew} date={sheet.date} dayLabel={`${week.days.find(d => d.date === sheet.date)?.day} ${fmtLong(sheet.date)}`}
          onChange={cell => save(sheetCrew.id, sheet.date, cell)} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}

// ─── Office view: live summary, any department, admin override, exports ───────
function OfficeAttendance() {
  const { user } = useAuth();
  const canEdit = !!user && user.role !== 'guest';
  const canExport = canEdit;
  const online = useOnline();
  const [productions, setProductions] = useState<Production[]>([]);
  const [productionId, setProductionId] = useState('');
  const [weekEnding, setWeekEnding] = useState<string | undefined>(undefined);
  const [department, setDepartment] = useState('');
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [sheet, setSheet] = useState<{ crewId: string; date: string } | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  useEffect(() => {
    productionsApi.list().then(list => {
      const live = list.filter(p => p.status !== 'archived' && p.status !== 'complete');
      const sorted = [...(live.length ? live : list)].sort((a, b) => (a.status === 'active_build' ? -1 : 0) - (b.status === 'active_build' ? -1 : 0) || a.name.localeCompare(b.name));
      setProductions(sorted);
      if (sorted.length) setProductionId(p => p || sorted[0].id);
    }).catch(() => {});
  }, []);

  const { week, loadError, saveState, saveError, save, reload } = useAttendanceWeek({ weekEnding, productionId, enabled: !!productionId });

  const loadSummary = useCallback(() => {
    if (!productionId) return;
    attendanceApi.summary(productionId).then(s => { setSummary(s); setSummaryError(''); }).catch(() => setSummaryError('Connection lost — showing the last figures.'));
  }, [productionId]);
  // Live view: refresh every 30 seconds (Addendum 7 §7, polling option).
  useEffect(() => {
    loadSummary();
    const t = setInterval(loadSummary, 30_000);
    return () => clearInterval(t);
  }, [loadSummary]);

  const departments = useMemo(() => Array.from(new Set((week?.crew ?? []).map(c => c.department || 'Other'))), [week]);
  const shownWeek = useMemo(() => (week && department ? { ...week, crew: week.crew.filter(c => (c.department || 'Other') === department) } : week), [week, department]);
  const sheetCrew = sheet && week?.crew.find(c => c.id === sheet.crewId);

  const download = async (format: 'timesheet' | 'payroll') => {
    if (!week) return;
    setExporting(format);
    try {
      const blob = await attendanceApi.exportCsv(week.production.id, week.week_ending, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Attendance_${format === 'payroll' ? 'Payroll' : 'TimesheetImport'}_w-e-${week.week_ending}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <TopBar title="Attendance" subtitle="HOD daily attendance — live" />
      <main className="p-4 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Production" value={productionId} onChange={e => { setProductionId(e.target.value); setDepartment(''); }}
            className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white">
            {productions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <div className="inline-flex items-center gap-1">
            <button type="button" aria-label="Previous week" onClick={() => week && setWeekEnding(addDays(week.week_ending, -7))} className="p-2 rounded-lg border border-slate-200 bg-white"><ChevronLeft size={16} /></button>
            <span className="text-sm font-semibold text-slate-700 px-2">{week ? `W/C ${fmtLong(week.week_commencing)}` : '—'}</span>
            <button type="button" aria-label="Next week" onClick={() => week && setWeekEnding(addDays(week.week_ending, 7))} className="p-2 rounded-lg border border-slate-200 bg-white"><ChevronRight size={16} /></button>
          </div>
          <span className="text-sm ml-auto"><SaveIndicator state={saveState} error={saveError} online={online} /></span>
        </div>

        {/* Live summary (today) */}
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Users size={16} /> Today{summary ? ` · ${fmtLong(summary.date)}` : ''}</h2>
            <span className={`text-xs ${summaryError ? 'text-red-600 font-semibold' : 'text-slate-400'}`}>{summaryError || `Last updated ${fmtTime(summary?.generated_at ?? null)} · refreshes every 30s`}</span>
          </div>
          {summary ? (
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              <div className="rounded-lg bg-slate-900 text-white p-3"><p className="text-xs text-white/70">Crew IN</p><p className="text-2xl font-bold">{summary.total_in_today}<span className="text-sm font-normal text-white/70"> / {summary.total_crew}</span></p><p className="text-xs text-white/70">OT today {summary.total_ot_today}h</p></div>
              {summary.departments.map(d => (
                <div key={d.department} className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-500 truncate">{d.department}</p>
                  <p className="text-xl font-bold text-slate-900">{d.in_today}<span className="text-sm font-normal text-slate-500"> / {d.crew_total}</span></p>
                  <p className="text-xs text-slate-500">OT today <span className={d.ot_today ? 'text-amber-600 font-semibold' : ''}>{d.ot_today}h</span> · week {d.ot_week_to_date}h</p>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-400">{summaryError || 'Loading…'}</p>}
        </section>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap gap-1 bg-slate-100 rounded-lg p-0.5">
            {['', ...departments].map(d => (
              <button key={d || 'all'} type="button" onClick={() => setDepartment(d)} aria-pressed={department === d}
                className={`text-sm px-3 py-1.5 rounded-md ${department === d ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{d || 'All departments'}</button>
            ))}
          </div>
          {canExport && week && (
            <div className="ml-auto flex flex-wrap gap-2">
              <button type="button" onClick={() => download('timesheet')} disabled={!!exporting} className="inline-flex items-center gap-2 text-sm px-3 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-60"
                title="Import it in Timesheets → Import. It replaces the days on that week's timesheets — add travel/expenses after importing.">
                {exporting === 'timesheet' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Timesheet import CSV
              </button>
              <button type="button" onClick={() => download('payroll')} disabled={!!exporting} className="inline-flex items-center gap-2 text-sm px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-60">
                {exporting === 'payroll' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Payroll CSV
              </button>
            </div>
          )}
        </div>
        {canExport && week && <p className="text-xs text-slate-500">Timesheet import CSV → Timesheets → Import (you see a preview first). Import before adding travel or expenses: it replaces the days on that week&apos;s timesheets. Verified weeks are never overwritten.</p>}

        {loadError ? <p role="alert" className="text-sm text-red-600">{loadError.message} <button type="button" onClick={reload} className="underline">Retry</button></p>
          : shownWeek ? <WeekGrid week={shownWeek} showDepartment={!department} onPick={canEdit && online ? (c, date) => setSheet({ crewId: c.id, date }) : undefined} />
          : <p className="text-sm text-slate-400">Loading…</p>}
      </main>
      {sheet && sheetCrew && week && (
        <CellSheet crew={sheetCrew} date={sheet.date} dayLabel={`${week.days.find(d => d.date === sheet.date)?.day} ${fmtLong(sheet.date)}`}
          onChange={cell => { save(sheetCrew.id, sheet.date, cell); setTimeout(loadSummary, 500); }} onClose={() => setSheet(null)} />
      )}
    </>
  );
}
