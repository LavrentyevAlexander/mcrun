export interface Activity {
  date: string;
  name: string;
  strava_id: number;
  km: number;
  elapsed_sec: number;
  avg_pace: string | null;
  avg_hr: number | null;
  elevation: number | null;
  relative_effort: number | null;
  fitness_score: number | null;
  fitness_delta: number | null;
  atl_score: number | null;
  gap_pace: string | null;
  /** Grade-adjusted pace, s/km (from streams). */
  gap_sec?: number | null;
  /** Local start "YYYY-MM-DDTHH:MM". */
  start_local?: string | null;
  /** Steps per minute. */
  cadence?: number | null;
  /** Air temperature at mid-run, °C (open-meteo). */
  temp_c?: number | null;
  /** Aerobic decoupling (Pa:HR) in %, runs of 50 min+. */
  hr_drift?: number | null;
  /** Moving seconds (`sec`) and grade-adjusted metres (`m`) per bpm, starting at
   *  `min` (only with `?hr=1`). */
  hr_hist?: { min: number; sec: number[]; m?: number[] | null } | null;
  /** Best efforts within the run: distance in metres → seconds (only with `?hr=1`). */
  efforts?: Record<string, number> | null;
  gear: string;
}

export interface GearInfo {
  id: number;
  total_km: number;
  limit_km: number | null;
  image_url: string | null;
}

export interface GarminRecord {
  label: string;
  distance_m: number;
  time: string;
  pace: string;
  date: string;
  activity_id: number;
  activity_name: string;
}

/** Fastest segment per month for one distance (from Strava streams) + current record. */
export interface RecordProgression {
  distance_m: number;
  label: string;
  record_sec: number | null;
  months: { month: string; sec: number; date: string; strava_id: number; name: string }[];
}

export interface GarminMetrics {
  vo2_max: number | null;
  vo2_max_label: string | null;
  fitness_age: number | null;
  training_status: string | null;
  training_load: number | null;
  acute_load: number | null;
  hrv_last_night: number | null;
  hrv_weekly_avg: number | null;
  hrv_status: string | null;
  training_readiness: number | null;
  readiness_level: string | null;
  readiness_feedback: string | null;
  sleep_score: number | null;
  sleep_score_feedback: string | null;
  recovery_time: number | null;
  recovery_time_feedback: string | null;
  acwr_feedback: string | null;
  resting_hr: number | null;
  resting_hr_7day: string | null; // JSON string: [{date, value}]
  race_5k: string | null;
  race_10k: string | null;
  race_hm: string | null;
  race_marathon: string | null;
  lt_hr: number | null;
  lt_pace: string | null;
  endurance_score: number | null;
  endurance_label: string | null;
  avg_stress: number | null;
  heat_acclim_level: string | null;
  synced_at: string | null;
}

/** One night from GET /api/garmin_metrics?days=N; `date` is the wake-up date. */
export interface DailyHealth {
  date: string;
  sleep_score: number | null;
  sleep_sec: number | null;
  deep_sec: number | null;
  light_sec: number | null;
  rem_sec: number | null;
  awake_sec: number | null;
  /** Local wall-clock "YYYY-MM-DDTHH:MM". */
  sleep_start: string | null;
  sleep_end: string | null;
  hrv_avg: number | null;
  hrv_status: string | null;
  resting_hr: number | null;
  avg_sleep_stress: number | null;
  respiration_avg: number | null;
  body_battery_charged: number | null;
  training_readiness: number | null;
}

export interface HrZonesInfo {
  /** custom = athlete's own (athlete_zones, e.g. TrainingPeaks); garmin = Garmin's zones;
   *  lthr = derived from lactate threshold; default = built-in */
  source: "custom" | "garmin" | "lthr" | "default";
  /** Exclusive upper bounds of Z1–Z4; Z5 is everything above. */
  bounds: number[];
  lthr: number | null;
  /** custom only: where the zones came from (e.g. "TrainingPeaks"). */
  origin?: string | null;
  /** custom only: five zone names. */
  labels?: string[];
}

/** Athlete's own zones (athlete_zones), as saved from the Efficiency tab. */
export interface AthleteZones {
  source: string | null;
  lthr: number | null;
  threshold_pace_sec: number | null;
  /** sec/km, slowest first — exclusive limits of Z1…Z6 (7 zones). */
  pace_bounds: number[] | null;
  pace_labels: string[] | null;
  threshold_power_w: number | null;
  /** W, ascending — exclusive upper limits of zones 1–5 (6 zones). */
  power_bounds: number[] | null;
  power_labels: string[] | null;
  updated_at?: string | null;
}

/** Body of PUT /api/garmin_metrics?zones=1. */
export interface AthleteZonesInput extends Omit<AthleteZones, "updated_at"> {
  hr_bounds: number[];
  hr_labels: string[] | null;
}

export interface StatsResponse {
  activities: Activity[];
  gear_summary: Record<string, GearInfo>;
  /** Past competitions, date + name only (public; full records need sign-in). */
  race_days?: { date: string; name: string }[];
  hr_zones?: HrZonesInfo;
  /** With ?hr=1: the athlete's own zones (pace/power reference), null when none saved. */
  zones?: AthleteZones | null;
  error?: string;
}

export interface Competition {
  id: number;
  competition: string;
  location: string | null;
  date: string;
  distance: string;
  time: string | null;
  rank: string | null;
  link: string | null;
}

export type GoalStatus = "in_progress" | "achieved" | "failed";

export interface Goal {
  id: number;
  year: number;
  description: string;
  status: GoalStatus;
  result: string | null;
  sort_order: number;
}

export interface GarminActivity {
  id: string;
  date: string;
  name: string;
  activity_type: string;
  distance_km: number;
  duration_sec: number;
  calories: number | null;
  aerobic_te: number | null;
  anaerobic_te: number | null;
}

export interface CalendarRun {
  strava_id: number;
  date: string;
  name: string;
  km: number;
  moving_sec: number;
}

export interface CalendarData {
  planned: GarminActivity[];
  actual: CalendarRun[];
  /** Earliest date with a stored plan; runs before it have no plan record (null: none stored yet). */
  plan_tracked_since?: string | null;
}

/** The signed-in user (from GET /api/auth/me); "token" = read-only service token. */
export interface Session {
  name: string | null;
  picture: string | null;
  via: "session" | "token";
}

export type Tab = "home" | "runs" | "yearly" | "load" | "efficiency" | "habits" | "gear" | "health" | "calendar"
  | "competitions" | "goals" | "records" | "performance" | "utmb";

export interface UtmbIndexSnapshot {
  date: string;
  general_index: number | null;
  index_20k: number | null;
  index_50k: number | null;
  index_100k: number | null;
  index_100m: number | null;
  nationality?: string | null;
  age_group?: string | null;
  synced_at?: string | null;
}

export interface UtmbRace {
  date: string;
  event_name: string;
  race_name: string;
  distance_km: number | null;
  elevation_m: number | null;
  time: string | null;
  pi_category: string | null;
  rank: number | null;
  rank_gender: number | null;
  total_ranked: number | null;
  is_dnf: boolean;
  country: string | null;
}

export interface UtmbStats {
  current: UtmbIndexSnapshot | null;
  history: UtmbIndexSnapshot[];
  races: UtmbRace[];
}
