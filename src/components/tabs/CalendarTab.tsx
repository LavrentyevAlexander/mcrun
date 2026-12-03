import type { CalendarData, CalendarRun, GarminActivity } from "../../types";
import { localDateStr, formatDuration, planKnown, planStatus, weekAdherence, weekStart, workoutType } from "../../utils";
import type { PlanStatus } from "../../utils";
import Skeleton from "../Skeleton";

function typeEmoji(type: string): string {
  if (type === "running") return "🏃";
  if (type === "cycling") return "🚴";
  if (type === "swimming") return "🏊";
  if (type === "strength") return "💪";
  return "⚡";
}

function typeClass(type: string): string {
  if (type === "running") return "cal-run";
  if (type === "cycling") return "cal-bike";
  if (type === "swimming") return "cal-swim";
  if (type === "strength") return "cal-strength";
  return "cal-other";
}

const DOW_RU: Record<string, string> = { Mon: "Пн", Tue: "Вт", Wed: "Ср", Thu: "Чт", Fri: "Пт", Sat: "Сб", Sun: "Вс" };
const MON_RU: Record<string, string> = { Jan: "янв", Feb: "фев", Mar: "мар", Apr: "апр", May: "май", Jun: "июн", Jul: "июл", Aug: "авг", Sep: "сен", Oct: "окт", Nov: "ноя", Dec: "дек" };

function fmtDow(d: Date): string {
  const en = d.toLocaleString("en", { weekday: "short" });
  return DOW_RU[en] ?? en;
}

function fmtMonthDay(d: Date): string {
  const m = d.toLocaleString("en", { month: "short" });
  return `${d.getDate()} ${MON_RU[m] ?? m}`;
}

const STATUS_BADGE: Partial<Record<PlanStatus, { icon: string; label: string }>> = {
  done:   { icon: "✓", label: "Выполнено" },
  missed: { icon: "✗", label: "Пропущено" },
};

function Adherence({ title, done, total }: { title: string; done: number; total: number }) {
  if (total === 0) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <span className="cal-adherence-item">
      {title}: <b>{done}/{total}</b> ({pct}%)
    </span>
  );
}

interface CalendarTabProps {
  calendarData: CalendarData | null;
  calendarLoading: boolean;
  calendarError: string;
}

export default function CalendarTab({ calendarData, calendarLoading, calendarError }: CalendarTabProps) {
  const today = new Date();
  const todayStr = localDateStr(today);
  const thisMonday = weekStart(today);
  const lastMondayDate = new Date(thisMonday + "T00:00:00");
  lastMondayDate.setDate(lastMondayDate.getDate() - 7);
  const lastMonday = localDateStr(lastMondayDate);

  // This week's Monday through two weeks ahead.
  const first = new Date(thisMonday + "T00:00:00");
  const last = new Date(today);
  last.setDate(today.getDate() + 13);
  const days: Date[] = [];
  for (const d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) days.push(new Date(d));

  const planned = calendarData?.planned ?? [];
  const actual = calendarData?.actual ?? [];
  const runDates = new Set(actual.map((r) => r.date));

  const eventsByDate: Record<string, GarminActivity[]> = {};
  planned.forEach((e) => {
    (eventsByDate[e.date] ??= []).push(e);
  });
  const runsByDate: Record<string, CalendarRun[]> = {};
  actual.forEach((r) => {
    (runsByDate[r.date] ??= []).push(r);
  });

  const thisWeek = weekAdherence(planned, runDates, thisMonday, todayStr);
  const lastWeek = weekAdherence(planned, runDates, lastMonday, todayStr);

  return (
    <div className="cal-agenda-wrap">
      {calendarLoading && <Skeleton variant="lines" rows={7} />}
      {calendarError && <p className="error">{calendarError}</p>}
      {!calendarLoading && calendarData === null && !calendarError && (
        <p className="health-empty" style={{ textAlign: "center" }}>No data — sync Garmin to populate.</p>
      )}
      {!calendarLoading && calendarData && (thisWeek.total > 0 || lastWeek.total > 0) && (
        <div className="cal-adherence">
          <span className="cal-adherence-title">Беговые по плану</span>
          <Adherence title="эта неделя" {...thisWeek} />
          <Adherence title="прошлая" {...lastWeek} />
        </div>
      )}
      {!calendarLoading && calendarData && (
        <div className="cal-agenda">
          {days.map((d) => {
            const dateStr = localDateStr(d);
            const events = eventsByDate[dateStr] || [];
            const runs = runsByDate[dateStr] || [];
            const isToday = dateStr === todayStr;
            const isPast = dateStr < todayStr;
            // Runs on a day with no planned run are shown as unplanned extras —
            // but only where the plan is on record; earlier days just show the run.
            const hasPlannedRun = events.some((ev) => workoutType(ev.name, ev.activity_type) === "running");
            const known = planKnown(dateStr, calendarData.plan_tracked_since);
            const empty = events.length === 0 && runs.length === 0;
            return (
              <div key={dateStr} className={`cal-row${isToday ? " cal-row--today" : ""}${isPast ? " cal-row--past" : ""}${empty ? " cal-row--rest" : ""}`}>
                <div className="cal-row-label">
                  <span className="cal-row-dow">{isToday ? "сегодня" : fmtDow(d)}</span>
                  <span className="cal-row-date">{fmtMonthDay(d)}</span>
                </div>
                <div className="cal-row-events">
                  {empty && <span className="cal-rest-label">—</span>}
                  {events.map((ev) => {
                    const t = workoutType(ev.name, ev.activity_type);
                    const status = planStatus(ev, runDates, todayStr);
                    const badge = STATUS_BADGE[status];
                    return (
                      <div key={ev.id} className={`cal-card ${typeClass(t)} cal-card--${status}`}>
                        <div className="cal-card-top">
                          <span className="cal-card-emoji">{typeEmoji(t)}</span>
                          <span className="cal-card-name">{ev.name || t}</span>
                          {badge && (
                            <span className={`cal-status cal-status--${status}`} title={badge.label}>
                              {badge.icon} {badge.label}
                            </span>
                          )}
                        </div>
                        {(ev.distance_km > 0 || ev.duration_sec > 0) && (
                          <div className="cal-card-meta">
                            {ev.distance_km > 0 && <span>{ev.distance_km.toFixed(1)} км</span>}
                            {ev.duration_sec > 0 && <span>{formatDuration(ev.duration_sec)}</span>}
                          </div>
                        )}
                        {status === "done" && runs.map((r) => (
                          <div key={r.strava_id} className="cal-card-actual">
                            Факт: {r.km.toFixed(1)} км · {formatDuration(r.moving_sec)}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  {!hasPlannedRun && runs.map((r) => (
                    <div key={r.strava_id} className={`cal-card cal-run${known ? " cal-card--unplanned" : ""}`}
                      title={known ? undefined : "План на этот день не сохранён"}>
                      <div className="cal-card-top">
                        <span className="cal-card-emoji">🏃</span>
                        <span className="cal-card-name">{r.name}</span>
                        {known && <span className="cal-status cal-status--extra">вне плана</span>}
                      </div>
                      <div className="cal-card-meta">
                        <span>{r.km.toFixed(1)} км</span>
                        <span>{formatDuration(r.moving_sec)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
