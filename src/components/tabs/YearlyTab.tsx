import { useState } from "react";
import type { StatsResponse } from "../../types";
import YearlyChart from "../YearlyChart";
import MonthlyChart from "../MonthlyChart";
import WeeklyChart from "../WeeklyChart";
import CumulativeChart from "../CumulativeChart";
import LoadChart from "../LoadChart";
import { trainingLoadSeries, weeklyKm } from "../../utils";
import Skeleton from "../Skeleton";

interface YearlyTabProps {
  allTimeData: StatsResponse | null;
  allTimeLoading: boolean;
  allTimeError: string;
}

export default function YearlyTab({ allTimeData, allTimeLoading, allTimeError }: YearlyTabProps) {
  const [mileageView, setMileageView] = useState<"yearly" | "monthly" | "weekly" | "cumulative" | "load">("yearly");
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());

  const yearlyKm: Record<string, number> = {};
  const monthlyKm: Record<string, number> = {};
  if (allTimeData) {
    for (const a of allTimeData.activities) {
      const year = a.date.slice(0, 4);
      const ym = a.date.slice(0, 7);
      yearlyKm[year] = (yearlyKm[year] || 0) + a.km;
      monthlyKm[ym] = (monthlyKm[ym] || 0) + a.km;
    }
  }
  const availableYears = Object.keys(yearlyKm).map(Number).sort((a, b) => b - a);

  return (
    <>
      {allTimeError && <p className="error">{allTimeError}</p>}
      {allTimeLoading && <Skeleton variant="lines" rows={8} />}
      {!allTimeLoading && allTimeData && (
        <>
          <div className="mileage-controls">
            <div className="view-toggle">
              <button
                className={mileageView === "yearly" ? "active" : ""}
                onClick={() => setMileageView("yearly")}
              >Yearly</button>
              <button
                className={mileageView === "monthly" ? "active" : ""}
                onClick={() => setMileageView("monthly")}
              >Monthly</button>
              <button
                className={mileageView === "weekly" ? "active" : ""}
                onClick={() => setMileageView("weekly")}
              >Weekly</button>
              <button
                className={mileageView === "cumulative" ? "active" : ""}
                onClick={() => setMileageView("cumulative")}
              >Year to date</button>
              <button
                className={mileageView === "load" ? "active" : ""}
                onClick={() => setMileageView("load")}
              >Load</button>
            </div>
            {mileageView === "monthly" && (
              <div className="year-selector">
                {availableYears.map(y => (
                  <button
                    key={y}
                    className={selectedYear === y ? "active" : ""}
                    onClick={() => setSelectedYear(y)}
                  >{y}</button>
                ))}
              </div>
            )}
          </div>
          <div className="yearly-chart-wrap">
            {mileageView === "yearly" && <YearlyChart data={yearlyKm} />}
            {mileageView === "monthly" && <MonthlyChart data={monthlyKm} year={selectedYear} />}
            {mileageView === "weekly" && <WeeklyChart data={weeklyKm(allTimeData.activities)} />}
            {mileageView === "cumulative" && <CumulativeChart rows={allTimeData.activities} years={availableYears} />}
            {mileageView === "load" && (() => {
              const series = trainingLoadSeries(allTimeData.activities, new Date(), 180);
              return series.length > 1
                ? <LoadChart series={series} />
                : <p className="health-empty">No training-load data yet — run a Strava sync.</p>;
            })()}
          </div>
        </>
      )}
    </>
  );
}
