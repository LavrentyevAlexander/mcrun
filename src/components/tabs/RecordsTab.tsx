import type { GarminRecord, RecordProgression } from "../../types";
import RecordProgressionChart from "../RecordProgressionChart";
import Skeleton from "../Skeleton";
import { formatDuration, parseTimeStr, riegel } from "../../utils";

// Riegel is most reliable when extrapolating from a 5K–half effort.
const BASIS_MIN_M = 5000;
const BASIS_MAX_M = 21100;

/** The most recent record in the basis distance range, used for predictions. */
function pickBasis(records: GarminRecord[]): { rec: GarminRecord; sec: number } | null {
  let best: { rec: GarminRecord; sec: number } | null = null;
  for (const r of records) {
    const sec = parseTimeStr(r.time);
    if (sec === null || r.distance_m < BASIS_MIN_M || r.distance_m > BASIS_MAX_M || !/^\d{4}-/.test(r.date)) continue;
    if (!best || r.date > best.rec.date) best = { rec: r, sec };
  }
  return best;
}

interface RecordsTabProps {
  records: GarminRecord[] | null;
  progression: RecordProgression[] | null;
  recordsLoading: boolean;
  recordsError: string;
}

export default function RecordsTab({ records, progression, recordsLoading, recordsError }: RecordsTabProps) {
  const basis = records ? pickBasis(records) : null;

  return (
    <div className="table-compact">
      {recordsError && <p className="error">{recordsError}</p>}
      {recordsLoading && <Skeleton variant="table" rows={8} />}
      {!recordsLoading && records && (
        <table>
          <thead>
            <tr>
              <th>Distance</th>
              <th>Time</th>
              <th>Pace / min/km</th>
              <th>Date</th>
              <th>Activity</th>
              {basis && <th>Riegel</th>}
            </tr>
          </thead>
          <tbody>
            {records.map((r) => {
              const sec = parseTimeStr(r.time);
              const predicted = basis && r !== basis.rec && r.distance_m >= BASIS_MIN_M
                ? Math.round(riegel(basis.sec, basis.rec.distance_m, r.distance_m))
                : null;
              const faster = predicted !== null && sec !== null && predicted < sec;
              return (
              <tr key={r.label}>
                <td data-label="Distance">{r.label}</td>
                <td data-label="Time">{r.time}</td>
                <td data-label="Pace / min/km">{r.pace}</td>
                <td data-label="Date">{r.date.split("-").reverse().join(".")}</td>
                <td data-label="Activity">
                  <a href={`https://connect.garmin.com/modern/activity/${r.activity_id}`} target="_blank" rel="noopener noreferrer">
                    {r.activity_name || "Garmin"}
                  </a>
                </td>
                {basis && (
                  <td data-label="Riegel" style={faster ? { color: "var(--stat-good-fg)", fontWeight: 600 } : undefined}>
                    {predicted !== null ? formatDuration(predicted) : r === basis.rec ? "basis" : "—"}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {!recordsLoading && basis && (
        <p className="records-note">
          Riegel prediction from {basis.rec.label} {basis.rec.time} ({basis.rec.date.split("-").reverse().join(".")}).
          Green = predicted faster than the current record.
        </p>
      )}
      {!recordsLoading && progression && <RecordProgressionChart progression={progression} />}
    </div>
  );
}
