import { useState } from "react";
import type { AthleteZones, AthleteZonesInput, HrZonesInfo } from "../types";
import { parseNumberList, parsePace, zoneRangeText } from "../utils";

interface ZonesCardProps {
  hr: HrZonesInfo | undefined;
  /** Resolved HR zones (labels + exclusive `max`), as the charts use them. */
  hrZones: { label: string; max: number; color: string }[];
  zones: AthleteZones | null | undefined;
  /** Saves the athlete's own zones; resolves to an error message or null. */
  onSave: (input: AthleteZonesInput) => Promise<string | null>;
}

const DEFAULT_HR_LABELS = ["Recovery", "Endurance", "Steady state", "Tempo", "Interval"];
const DEFAULT_PACE_LABELS = ["Z1", "Z2", "Z3", "Z4", "Z5a", "Z5b", "Z5c"];
const DEFAULT_POWER_LABELS = ["Z1", "Z2", "Z3", "Z4", "Z5", "Z6"];

const fmtPace = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

function sourceText(hr: HrZonesInfo | undefined): string {
  if (!hr) return "";
  if (hr.source === "custom") return `Your zones${hr.origin ? ` from ${hr.origin}` : ""}${hr.lthr ? `, lactate threshold ${hr.lthr} bpm` : ""}`;
  if (hr.source === "garmin") return "Heart-rate zones from Garmin (set your own below)";
  if (hr.source === "lthr") return `Heart-rate zones from lactate threshold ${hr.lthr} bpm (set your own below)`;
  return "Default heart-rate zones (set your own below)";
}

/** Training zones: HR (drives the analytics), pace and power (reference), with an edit form. */
export default function ZonesCard({ hr, hrZones, zones, onSave }: ZonesCardProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    source: "", lthr: "", hr: "", thresholdPace: "", pace: "", thresholdPower: "", power: "",
  });

  const hrBounds = hrZones.slice(0, -1).map((z) => z.max);

  function startEdit() {
    setForm({
      source: zones?.source ?? "",
      lthr: String(zones?.lthr ?? hr?.lthr ?? ""),
      hr: hrBounds.join(", "),
      thresholdPace: zones?.threshold_pace_sec ? fmtPace(zones.threshold_pace_sec) : "",
      pace: zones?.pace_bounds?.map(fmtPace).join(", ") ?? "",
      thresholdPower: zones?.threshold_power_w ? String(zones.threshold_power_w) : "",
      power: zones?.power_bounds?.join(", ") ?? "",
    });
    setError("");
    setEditing(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const hrB = parseNumberList(form.hr);
    if (!hrB || hrB.length !== 4) return setError("Heart rate: enter 4 numbers — the first bpm of zones 2 to 5.");
    const paceB = form.pace.trim() ? parseNumberList(form.pace, true) : null;
    if (form.pace.trim() && (!paceB || paceB.length !== 6)) return setError("Pace: enter 6 paces as m:ss — where zones 2 to 7 start, slowest first.");
    const powerB = form.power.trim() ? parseNumberList(form.power) : null;
    if (form.power.trim() && (!powerB || powerB.length !== 5)) return setError("Power: enter 5 numbers — the first watt of zones 2 to 6.");
    const tPace = form.thresholdPace.trim() ? parsePace(form.thresholdPace) : null;
    if (form.thresholdPace.trim() && tPace === null) return setError("Threshold pace: use m:ss, e.g. 4:53.");
    const num = (s: string) => (s.trim() && /^\d+$/.test(s.trim()) ? Number(s.trim()) : null);

    setSaving(true);
    setError("");
    const err = await onSave({
      source: form.source.trim() || null,
      lthr: num(form.lthr),
      hr_bounds: hrB,
      hr_labels: hr?.labels ?? DEFAULT_HR_LABELS,
      threshold_pace_sec: tPace,
      pace_bounds: paceB,
      pace_labels: paceB ? zones?.pace_labels ?? DEFAULT_PACE_LABELS : null,
      threshold_power_w: num(form.thresholdPower),
      power_bounds: powerB,
      power_labels: powerB ? zones?.power_labels ?? DEFAULT_POWER_LABELS : null,
    });
    setSaving(false);
    if (err) setError(err);
    else setEditing(false);
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <section className="an-section zones-card">
      <h3>Training zones</h3>
      <p className="chart-caption">
        {sourceText(hr)}. Heart-rate zones drive the analytics (Z2 pace, time in zones on History); pace and power zones are for reference.
      </p>

      {!editing ? (
        <>
          <div className="zones-grid">
            <table className="zones-table">
              <thead><tr><th colSpan={2}>Heart rate, bpm</th></tr></thead>
              <tbody>
                {hrZones.map((z, i) => (
                  <tr key={z.label}>
                    <td><span className="zone-dot" style={{ background: z.color }} />{z.label}</td>
                    <td>{zoneRangeText(hrBounds, i, "hr")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {zones?.pace_bounds && (
              <table className="zones-table">
                <thead><tr><th colSpan={2}>Pace, /km{zones.threshold_pace_sec ? ` · threshold ${fmtPace(zones.threshold_pace_sec)}` : ""}</th></tr></thead>
                <tbody>
                  {(zones.pace_labels ?? DEFAULT_PACE_LABELS).map((l, i) => (
                    <tr key={l + i}><td>{l}</td><td>{zoneRangeText(zones.pace_bounds!, i, "pace")}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {zones?.power_bounds && (
              <table className="zones-table">
                <thead><tr><th colSpan={2}>Running power, W{zones.threshold_power_w ? ` · threshold ${zones.threshold_power_w}` : ""}</th></tr></thead>
                <tbody>
                  {(zones.power_labels ?? DEFAULT_POWER_LABELS).map((l, i) => (
                    <tr key={l + i}><td>{l}</td><td>{zoneRangeText(zones.power_bounds!, i, "power")}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <button className="zones-edit" onClick={startEdit}>Edit zones</button>
        </>
      ) : (
        <form className="zones-form" onSubmit={save}>
          <label>Source <input value={form.source} onChange={set("source")} placeholder="TrainingPeaks" maxLength={40} /></label>
          <label>Lactate threshold HR, bpm <input value={form.lthr} onChange={set("lthr")} inputMode="numeric" /></label>
          <label className="zones-form-wide">Heart rate — first bpm of zones 2–5
            <input value={form.hr} onChange={set("hr")} placeholder="140, 157, 171, 183" required />
          </label>
          <label>Threshold pace, /km <input value={form.thresholdPace} onChange={set("thresholdPace")} placeholder="4:53" /></label>
          <label className="zones-form-wide">Pace — where zones 2–7 start, slowest first
            <input value={form.pace} onChange={set("pace")} placeholder="6:42, 6:02, 5:10, 4:53, 4:44, 4:23" />
          </label>
          <label>Threshold power, W <input value={form.thresholdPower} onChange={set("thresholdPower")} inputMode="numeric" /></label>
          <label className="zones-form-wide">Power — first watt of zones 2–6
            <input value={form.power} onChange={set("power")} placeholder="191, 260, 311, 362, 414" />
          </label>
          {error && <p className="error">{error}</p>}
          <div className="zones-form-actions">
            <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            <button type="button" className="zones-btn-muted" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
