import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import EarthquakeMap from "./EarthquakeMap";
import CableSimulation3D from "./CableSimulation3D";
import { AnomalyDashboard, type AnomalyRecord } from "./AnomalyDashboard";
import "./App.css";

const API_URL = "http://127.0.0.1:8000/api/v1/earthquakes";

export interface Assessment {
  usgs_id: string;
  location: string;
  magnitude: number | null;
  depth_km: number | null;
  latitude: number | null;
  longitude: number | null;
  event_time: string | null;
  tsunami: boolean;
  hazard_score: number;
  hazard_category: string;
  nearest_cable: string | null;
  cable_distance_km: number | null;
  cable_exposure: string | null;
  cable_proximity_score?: number;
  cable_risk_score?: number;
  cable_risk_category?: string;
  assessment_type?: string;
  // Official USGS ShakeMap measurements
  pga?: number | null;
  pgv?: number | null;
  mmi?: number | null;
  shakemap_available?: boolean;
  shakemap_version?: number | string | null;
  shakemap_timestamp?: string | null;
}

interface AssessmentResponse {
  total_assessed: number;
  assessments: Assessment[];
  shakemap_disclaimer?: string;
}

type Page =
  | "dashboard"
  | "anomalies"
  | "risk-assessment"
  | "event-details"
  | "map"
  | "simulation";

function formatNumber(
  value: number | null | undefined,
  digits = 2
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "N/A";
  }

  return value.toFixed(digits);
}

function formatDate(value: string | null): string {
  if (!value) return "N/A";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "N/A"
    : date.toLocaleString();
}

function getRiskCategory(event: Assessment): string {
  return event.cable_risk_category || "UNKNOWN";
}

function App() {
  const [data, setData] = useState<AssessmentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [selectedEarthquakeId, setSelectedEarthquakeId] = useState("");
  const [activePage, setActivePage] = useState<Page>("dashboard");

  // ML Anomaly Detection state
  const [anomalies, setAnomalies] = useState<AnomalyRecord[]>([]);
  const [anomaliesLoading, setAnomaliesLoading] = useState(true);
  const [anomaliesError, setAnomaliesError] = useState("");

  // Live ocean event monitoring & notification state
  const [autoPoll, setAutoPoll] = useState(true);
  const [newLiveEvent, setNewLiveEvent] = useState<Assessment | null>(null);
  const [recentNewIds, setRecentNewIds] = useState<Set<string>>(new Set());

  // Prevent duplicate notifications for the same USGS event ID across cycles
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const notifiedEventIdsRef = useRef<Set<string>>(new Set());
  const isInitialFetchRef = useRef<boolean>(true);

  const fetchAnomalies = useCallback(async (isBackground = false) => {
    if (!isBackground) {
      setAnomaliesLoading(true);
    }
    setAnomaliesError("");

    try {
      const response = await fetch(`${API_URL}/anomalies?limit=100`);
      if (!response.ok) {
        throw new Error(`Anomaly detection API returned status ${response.status}`);
      }
      const result: AnomalyRecord[] = await response.json();
      if (Array.isArray(result)) {
        setAnomalies(result);
      }
    } catch (err) {
      setAnomaliesError(
        err instanceof Error
          ? err.message
          : "Unable to retrieve anomaly detections"
      );
    } finally {
      if (!isBackground) {
        setAnomaliesLoading(false);
      }
    }
  }, []);

  const fetchAssessments = useCallback(async (isBackground = false) => {
    if (!isBackground) {
      setLoading(true);
    }
    setError("");

    try {
      // 1. Trigger real-time USGS ingestion (POST /sync-live)
      try {
        await fetch(`${API_URL}/sync-live`, { method: "POST" });
      } catch (syncErr) {
        console.warn("Live USGS ingestion sync warning:", syncErr);
      }

      // 2. Fetch updated read-only hazard assessment feed
      const response = await fetch(
        `${API_URL}/hazard-assessment?limit=100`
      );

      if (!response.ok) {
        throw new Error(`API request failed: ${response.status}`);
      }

      const result: AssessmentResponse = await response.json();

      if (!Array.isArray(result.assessments)) {
        throw new Error("Unexpected API response");
      }

      // Live event detection & duplicate notification prevention
      if (isInitialFetchRef.current) {
        // First load: seed all existing event IDs so we don't spam notifications
        const initialIds = new Set(
          result.assessments.map((event) => event.usgs_id)
        );
        seenEventIdsRef.current = initialIds;
        notifiedEventIdsRef.current = new Set(initialIds);
        isInitialFetchRef.current = false;
      } else {
        // Detect genuinely new events that have not been seen or notified before
        const newlyDetected = result.assessments.filter(
          (event) =>
            !seenEventIdsRef.current.has(event.usgs_id) &&
            !notifiedEventIdsRef.current.has(event.usgs_id)
        );

        if (newlyDetected.length > 0) {
          // Register in seen and notified sets to permanently prevent duplicate alerts
          newlyDetected.forEach((event) => {
            seenEventIdsRef.current.add(event.usgs_id);
            notifiedEventIdsRef.current.add(event.usgs_id);
          });

          // Highlight newly detected events in the Live Event Feed table
          setRecentNewIds((prev) => {
            const next = new Set(prev);
            newlyDetected.forEach((e) => next.add(e.usgs_id));
            return next;
          });

          // Trigger prominent notification banner for the newest event
          setNewLiveEvent(newlyDetected[0]);
        }
      }

      setData(result);
      setLastUpdated(new Date().toLocaleTimeString());

      setSelectedEarthquakeId((currentId) =>
        result.assessments.some(
          (event) => event.usgs_id === currentId
        )
          ? currentId
          : result.assessments[0]?.usgs_id ?? ""
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to backend"
      );
    } finally {
      if (!isBackground) {
        setLoading(false);
      }
    }
  }, []);

  // Periodic polling every 30 seconds
  useEffect(() => {
    fetchAssessments();
    fetchAnomalies();

    if (!autoPoll) return;
    const interval = setInterval(() => {
      fetchAssessments(true);
      fetchAnomalies(true);
    }, 30000);

    return () => clearInterval(interval);
  }, [autoPoll, fetchAssessments, fetchAnomalies]);

  const assessments = data?.assessments ?? [];

  const selectedAnomaly = anomalies.find((a) => a.usgs_id === selectedEarthquakeId);

  const selectedEarthquake: Assessment | null =
    assessments.find(
      (event) => event.usgs_id === selectedEarthquakeId
    ) ??
    (selectedAnomaly
      ? {
          usgs_id: selectedAnomaly.usgs_id,
          location: selectedAnomaly.earthquake_location,
          magnitude: selectedAnomaly.magnitude,
          depth_km: selectedAnomaly.depth_km ?? selectedAnomaly.depth,
          latitude: null,
          longitude: null,
          event_time: selectedAnomaly.event_time ?? null,
          tsunami: selectedAnomaly.tsunami_status ?? selectedAnomaly.tsunami,
          hazard_score: 50,
          hazard_category: selectedAnomaly.threat_level,
          nearest_cable: selectedAnomaly.cable_name ?? null,
          cable_distance_km: selectedAnomaly.distance_km ?? selectedAnomaly.cable_distance,
          cable_exposure: selectedAnomaly.threat_level,
          cable_risk_category:
            selectedAnomaly.threat_level === "CRITICAL"
              ? "HIGH"
              : selectedAnomaly.threat_level === "ELEVATED"
                ? "MODERATE"
                : "LOW",
          cable_risk_score: selectedAnomaly.anomaly_score * 100,
        }
      : assessments[0] ?? null);

  const latestEvent = assessments[0] ?? null;

  const statistics = useMemo(
    () => ({
      high: assessments.filter(
        (event) => getRiskCategory(event) === "HIGH"
      ).length,

      moderate: assessments.filter(
        (event) => getRiskCategory(event) === "MODERATE"
      ).length,

      low: assessments.filter(
        (event) => getRiskCategory(event) === "LOW"
      ).length,

      tsunami: assessments.filter(
        (event) => event.tsunami
      ).length,
    }),
    [assessments]
  );

  const selectedRiskCategory =
    selectedEarthquake?.cable_risk_category || "UNKNOWN";

  const selectedRiskClass = selectedRiskCategory.toLowerCase();

  const recommendations = (() => {
    if (selectedRiskCategory === "HIGH") {
      return [
        "Prioritize an engineering review of the nearby submarine cable route.",
        "Inspect relevant cable routes and landing stations according to operator procedures.",
        "Verify backup communication routes and network failover readiness.",
        "Monitor official earthquake, tsunami and seabed-related advisories.",
        "Coordinate with cable operators and relevant authorities.",
      ];
    }

    if (selectedRiskCategory === "MODERATE") {
      return [
        "Increase monitoring of the nearby cable route and landing stations.",
        "Review earthquake and tsunami advisories.",
        "Verify backup communication routes and failover systems.",
        "Plan targeted inspections according to cable operator procedures.",
      ];
    }

    if (selectedRiskCategory === "LOW") {
      return [
        "Continue routine monitoring of submarine cable routes.",
        "Maintain periodic cable inspection and maintenance schedules.",
        "Keep network backup and contingency plans updated.",
      ];
    }

    return [
      "Recommendations are unavailable because no cable-risk assessment was found.",
    ];
  })();

  const navigateTo = (page: Page) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const navigationItems: { id: Page; label: string }[] = [
    { id: "dashboard", label: "Dashboard" },
    { id: "anomalies", label: "ML Anomalies" },
    { id: "risk-assessment", label: "Risk Assessment" },
    { id: "event-details", label: "Event Details" },
    { id: "map", label: "Global Map" },
    { id: "simulation", label: "3D Simulation + Precautions" },
  ];

  return (
    <div className="dashboard">
      <header className="topbar">
        <div className="brand">
          <span className="brand-icon">◈</span>

          <div>
            <h1>NEXUS ABYSS</h1>
            <p>PLANETARY INTELLIGENCE SYSTEM</p>
          </div>
        </div>

        <div className="header-right">
          <div className="system-status">
            <span className={`status-dot ${autoPoll ? "pulse" : ""}`}></span>
            {autoPoll ? "LIVE MONITORING ACTIVE (30S)" : "SYSTEM ONLINE (PAUSED)"}
          </div>

          <button
            className="refresh-button"
            onClick={() => {
              fetchAssessments(false);
              fetchAnomalies(false);
            }}
            disabled={loading || anomaliesLoading}
          >
            {loading || anomaliesLoading ? "Loading..." : "↻ Refresh Data"}
          </button>
        </div>
      </header>

      {/* MAIN NAVIGATION */}
      <nav className="page-navigation">
        {navigationItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={activePage === item.id ? "active" : ""}
            onClick={() => navigateTo(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="main-content">
        {/* PROMINENT NEW EVENT DETECTED NOTIFICATION BANNER */}
        {newLiveEvent && (
          <div className="live-alert-banner" role="alert">
            <div className="live-alert-header">
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span className="live-alert-pulse"></span>
                <strong>NEW EVENT DETECTED</strong>
                <span className="live-alert-badge">LIVE USGS OBSERVATION</span>
                <span
                  className={`risk-label ${(newLiveEvent.cable_risk_category || "low").toLowerCase()}`}
                  style={{ fontSize: "11px", padding: "2px 8px" }}
                >
                  {newLiveEvent.cable_risk_category || "UNKNOWN"} RISK
                </span>
              </div>
              <button
                className="live-alert-close"
                onClick={() => setNewLiveEvent(null)}
                title="Dismiss Notification"
                aria-label="Dismiss notification"
              >
                ✕
              </button>
            </div>

            <div className="live-alert-body">
              <div className="live-alert-field">
                <small>LOCATION</small>
                <strong>{newLiveEvent.location}</strong>
              </div>

              <div className="live-alert-field">
                <small>MAGNITUDE</small>
                <strong style={{ color: "#25d9e8" }}>
                  M{formatNumber(newLiveEvent.magnitude, 1)}
                </strong>
              </div>

              <div className="live-alert-field">
                <small>FOCAL DEPTH</small>
                <strong>{formatNumber(newLiveEvent.depth_km, 1)} km</strong>
              </div>

              <div className="live-alert-field">
                <small>EVENT TIME</small>
                <span>{formatDate(newLiveEvent.event_time)}</span>
              </div>

              <div className="live-alert-field">
                <small>NEAREST SUBMARINE CABLE</small>
                <strong>{newLiveEvent.nearest_cable || "N/A"}</strong>
              </div>

              <div className="live-alert-field">
                <small>CABLE DISTANCE</small>
                <strong>{formatNumber(newLiveEvent.cable_distance_km, 1)} km</strong>
              </div>

              <div className="live-alert-field">
                <small>PRELIMINARY CABLE RISK</small>
                <span
                  className={`risk-label ${(newLiveEvent.cable_risk_category || "low").toLowerCase()}`}
                >
                  {newLiveEvent.cable_risk_category || "UNKNOWN"}
                </span>
              </div>

              <div className="live-alert-field">
                <small>TSUNAMI STATUS</small>
                {newLiveEvent.tsunami ? (
                  <span className="tsunami-yes">⚠️ TSUNAMI INDICATED</span>
                ) : (
                  <span className="tsunami-no">✓ NO TSUNAMI ACTIVITY</span>
                )}
              </div>
            </div>

            <div className="live-alert-actions">
              <button
                className="live-alert-action-btn"
                onClick={() => {
                  setSelectedEarthquakeId(newLiveEvent.usgs_id);
                  navigateTo("simulation");
                  setNewLiveEvent(null);
                }}
              >
                🌊 Inspect in 3D Ocean Simulation
              </button>

              <button
                className="live-alert-dismiss-btn"
                onClick={() => setNewLiveEvent(null)}
              >
                ✕ Dismiss Notification
              </button>
            </div>
          </div>
        )}

        {/* DASHBOARD PAGE */}
        {activePage === "dashboard" && (
          <>
            <section id="dashboard" className="intro">
              <p className="eyebrow">
                OCEAN · NETWORK · INTELLIGENCE
              </p>

              <h2>
                Understanding the <span>Ocean–Digital Nexus.</span>
              </h2>

              <p className="description">
                Monitoring environmental events and assessing their
                proximity to global submarine communication infrastructure.
              </p>
            </section>

            {/* LIVE STATUS BAR */}
            <section className="live-status-bar">
              <div className="live-status-item">
                <small>LIVE POLLING</small>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span className={`status-dot ${autoPoll ? "pulse" : ""}`}></span>
                  <strong>{autoPoll ? "ACTIVE (30s)" : "PAUSED"}</strong>
                </div>
              </div>

              <div className="live-status-item">
                <small>LATEST DETECTED EVENT</small>
                <strong title={latestEvent?.location || "N/A"}>
                  {latestEvent
                    ? `M${formatNumber(latestEvent.magnitude, 1)} · ${latestEvent.location.slice(0, 32)}${latestEvent.location.length > 32 ? "..." : ""}`
                    : "No events recorded"}
                </strong>
              </div>

              <div className="live-status-item">
                <small>CURRENT RISK PROFILE</small>
                <strong
                  style={{
                    color:
                      latestEvent?.cable_risk_category === "HIGH"
                        ? "#ff526e"
                        : latestEvent?.cable_risk_category === "MODERATE"
                          ? "#ffb547"
                          : "#16d9df",
                  }}
                >
                  {latestEvent?.cable_risk_category || "NOMINAL"}
                </strong>
              </div>

              <div className="live-status-item">
                <small>TSUNAMI ACTIVITY</small>
                <strong
                  style={{
                    color: latestEvent?.tsunami ? "#ff526e" : "#16d9df",
                  }}
                >
                  {latestEvent?.tsunami ? "⚠️ INDICATED" : "NONE INDICATED"}
                </strong>
              </div>

              <div className="live-status-item">
                <small>LAST SYNCED</small>
                <strong className="updated-time">{lastUpdated || "--:--:--"}</strong>
              </div>

              <div className="live-status-actions">
                <button
                  className="toggle-poll-btn"
                  onClick={() => setAutoPoll((prev) => !prev)}
                >
                  {autoPoll ? "⏸ Pause Polling" : "▶ Resume Polling"}
                </button>
              </div>
            </section>

            {error && (
              <div className="error-banner">
                <strong>Backend connection error:</strong> {error}

                <p>
                  Check that your FastAPI server is running at
                  http://127.0.0.1:8000.
                </p>

                <button onClick={() => fetchAssessments(false)}>
                  Try Again
                </button>
              </div>
            )}

            <section className="stats-grid">
              <div className="stat-card">
                <p>TOTAL ASSESSED</p>
                <h3>
                  {loading ? "..." : data?.total_assessed ?? 0}
                </h3>
                <span>Earthquake observations</span>
              </div>

              <div className="stat-card">
                <p>HIGH CABLE RISK</p>
                <h3 className="high-text">
                  {loading ? "..." : statistics.high}
                </h3>
                <span>High screening category</span>
              </div>

              <div className="stat-card">
                <p>MODERATE CABLE RISK</p>
                <h3 className="moderate-text">
                  {loading ? "..." : statistics.moderate}
                </h3>
                <span>Moderate screening category</span>
              </div>

              <div className="stat-card">
                <p>LOW CABLE RISK</p>
                <h3 className="low-text">
                  {loading ? "..." : statistics.low}
                </h3>
                <span>Low screening category</span>
              </div>
            </section>

            <section className="stats-grid secondary-stats">
              <div className="stat-card">
                <p>TSUNAMI FLAGGED EVENTS</p>
                <h3>{loading ? "..." : statistics.tsunami}</h3>
                <span>USGS tsunami indicator</span>
              </div>

              <div className="stat-card">
                <p>DATA SOURCE</p>
                <h3>USGS</h3>
                <span>Earthquake catalog</span>
              </div>

              <div className="stat-card">
                <p>CABLE ROUTE FEATURES</p>
                <h3>708</h3>
                <span>Imported route segments</span>
              </div>

              <div className="stat-card">
                <p>LAST UPDATED</p>
                <h3 className="updated-time">
                  {lastUpdated || "--"}
                </h3>
                <span>Last successful API response</span>
              </div>
            </section>

            {/* LATEST OCEAN EVENTS PANEL (LIVE EVENT FEED) */}
            <section className="panel latest-events-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">LIVE EVENT FEED</p>
                  <h2>Latest Ocean Seismic Events</h2>
                  <p className="panel-description">
                    Recent seismic events screened against nearest submarine communication cables.
                  </p>
                </div>
                <span className="record-count">TOP 5 RECENT</span>
              </div>

              <div className="table-wrapper">
                <table className="assessment-table">
                  <thead>
                    <tr>
                      <th>EVENT TIME</th>
                      <th>LOCATION</th>
                      <th>MAGNITUDE</th>
                      <th>DEPTH</th>
                      <th>NEAREST CABLE</th>
                      <th>DISTANCE</th>
                      <th>CABLE RISK</th>
                      <th>TSUNAMI</th>
                      <th>3D SIMULATION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assessments.slice(0, 5).map((event) => {
                      const isNew = recentNewIds.has(event.usgs_id);

                      return (
                        <tr
                          key={event.usgs_id}
                          className={isNew ? "highlighted-new-row" : ""}
                        >
                          <td>
                            <small>{formatDate(event.event_time)}</small>
                            {isNew && <span className="new-event-pill">NEW</span>}
                          </td>
                          <td>
                            <strong>{event.location}</strong>
                          </td>
                          <td>
                            <span style={{ fontWeight: 700, color: isNew ? "#25d9e8" : "inherit" }}>
                              M{formatNumber(event.magnitude, 1)}
                            </span>
                          </td>
                          <td>{formatNumber(event.depth_km, 1)} km</td>
                          <td>{event.nearest_cable || "N/A"}</td>
                          <td>{formatNumber(event.cable_distance_km, 1)} km</td>
                          <td>
                            <span
                              className={`risk-label ${(event.cable_risk_category || "low").toLowerCase()}`}
                            >
                              {event.cable_risk_category || "UNKNOWN"}
                            </span>
                          </td>
                          <td>
                            {event.tsunami ? (
                              <span className="tsunami-yes">⚠️ YES</span>
                            ) : (
                              <span className="tsunami-no">NO</span>
                            )}
                          </td>
                          <td>
                            <button
                              className="action-simulate-btn"
                              onClick={() => {
                                setSelectedEarthquakeId(event.usgs_id);
                                navigateTo("simulation");
                              }}
                            >
                              🌊 View 3D
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* ISOLATION FOREST ML ANOMALY DETECTION SECTION */}
            <AnomalyDashboard
              anomalies={anomalies}
              loading={anomaliesLoading}
              error={anomaliesError}
              onRefresh={() => fetchAnomalies(false)}
              onSelectEarthquake={(id) => setSelectedEarthquakeId(id)}
              onNavigateToSimulation={() => navigateTo("simulation")}
            />

            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">RISK INTELLIGENCE</p>
                  <h2>Cable Risk Distribution</h2>
                </div>
              </div>

              <div className="risk-grid">
                <div className="risk-card high-card">
                  <h3>HIGH</h3>
                  <p>{loading ? "..." : statistics.high}</p>
                  <span>High screening category</span>
                </div>

                <div className="risk-card moderate-card">
                  <h3>MODERATE</h3>
                  <p>{loading ? "..." : statistics.moderate}</p>
                  <span>Moderate screening category</span>
                </div>

                <div className="risk-card low-card">
                  <h3>LOW</h3>
                  <p>{loading ? "..." : statistics.low}</p>
                  <span>Low screening category</span>
                </div>
              </div>
            </section>

            <section className="methodology-note">
              <p className="eyebrow">ASSESSMENT METHODOLOGY</p>
              <h3>Preliminary Environmental Risk Screening</h3>

              <p>
                The displayed scores combine earthquake characteristics
                and cable proximity according to the project's current
                rule-based model. They are screening indicators, not
                measured probabilities of submarine cable failure.
                Actual cable damage requires additional evidence such as
                seabed conditions, fault characteristics, cable design
                and verified infrastructure status.
              </p>
            </section>
          </>
        )}

        {/* ML ANOMALIES PAGE */}
        {activePage === "anomalies" && (
          <AnomalyDashboard
            anomalies={anomalies}
            loading={anomaliesLoading}
            error={anomaliesError}
            onRefresh={() => fetchAnomalies(false)}
            onSelectEarthquake={(id) => setSelectedEarthquakeId(id)}
            onNavigateToSimulation={() => navigateTo("simulation")}
          />
        )}

        {/* RISK ASSESSMENT PAGE */}
        {activePage === "risk-assessment" && (
          <section id="risk-assessment" className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">PRELIMINARY RISK ANALYSIS</p>
                <h2>Earthquake Hazard Assessment</h2>

                <p className="panel-description">
                  Earthquake hazard, nearest submarine cable and
                  preliminary cable-risk screening.
                </p>
              </div>

              <span className="record-count">
                {assessments.length} RECORDS
              </span>
            </div>

            {loading && (
              <p className="message">
                Loading hazard assessment data...
              </p>
            )}

            {!loading && !error && (
              <div className="table-wrapper">
                <table className="assessment-table">
                  <thead>
                    <tr>
                      <th>LOCATION</th>
                      <th>MAGNITUDE</th>
                      <th>DEPTH (KM)</th>
                      <th>MMI</th>
                      <th>PGA (%g)</th>
                      <th>PGV (cm/s)</th>
                      <th>HAZARD SCORE</th>
                      <th>HAZARD CATEGORY</th>
                      <th>NEAREST CABLE</th>
                      <th>DISTANCE (KM)</th>
                      <th>CABLE RISK SCORE</th>
                      <th>CABLE RISK</th>
                    </tr>
                  </thead>

                  <tbody>
                    {assessments.map((event) => {
                      const category = getRiskCategory(event);

                      return (
                        <tr
                          key={event.usgs_id}
                          onClick={() =>
                            setSelectedEarthquakeId(event.usgs_id)
                          }
                          className={
                            selectedEarthquakeId === event.usgs_id
                              ? "selected-row"
                              : ""
                          }
                          style={{ cursor: "pointer" }}
                        >
                          <td>
                            <strong>
                              {event.location || "Unknown"}
                            </strong>
                            <small>{event.usgs_id}</small>
                          </td>

                          <td>{formatNumber(event.magnitude, 1)}</td>
                          <td>{formatNumber(event.depth_km)}</td>

                          {/* ShakeMap Ground Motion Measurements */}
                          <td>
                            {event.mmi != null ? (
                              <span style={{ fontWeight: 600, color: event.mmi >= 6 ? "#ff526e" : "#ffb547" }}>
                                {formatNumber(event.mmi, 1)}
                              </span>
                            ) : (
                              <span style={{ color: "#7fa8c0" }}>N/A</span>
                            )}
                          </td>

                          <td>
                            {event.pga != null ? (
                              <span>{formatNumber(event.pga, 2)}%g</span>
                            ) : (
                              <span style={{ color: "#7fa8c0" }}>N/A</span>
                            )}
                          </td>

                          <td>
                            {event.pgv != null ? (
                              <span>{formatNumber(event.pgv, 2)}</span>
                            ) : (
                              <span style={{ color: "#7fa8c0" }}>N/A</span>
                            )}
                          </td>

                          <td>{formatNumber(event.hazard_score, 0)}</td>

                          <td>
                            <span
                              className={`risk-label ${
                                event.hazard_category?.toLowerCase() ||
                                "unknown"
                              }`}
                            >
                              {event.hazard_category || "N/A"}
                            </span>
                          </td>

                          <td>{event.nearest_cable || "N/A"}</td>

                          <td>
                            {formatNumber(event.cable_distance_km)}
                          </td>

                          <td>
                            {formatNumber(event.cable_risk_score)}
                          </td>

                          <td>
                            <span
                              className={`risk-label ${category.toLowerCase()}`}
                            >
                              {category}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {assessments.length === 0 && (
                  <p className="message">
                    No assessment records found.
                  </p>
                )}
              </div>
            )}

            <p className="panel-description">
              Click any earthquake row to select it for the 3D simulation
              and precaution recommendations.
            </p>

            <div
              style={{
                marginTop: "18px",
                padding: "16px 20px",
                background: "rgba(8, 26, 40, 0.75)",
                border: "1px solid #1c4b66",
                borderLeft: "4px solid #ffb547",
                borderRadius: "8px",
                color: "#b8dce8",
                fontSize: "12px",
                lineHeight: 1.6,
              }}
            >
              <strong style={{ color: "#ffc14d", display: "block", marginBottom: "4px" }}>
                ⚠️ SCIENTIFIC DISCLAIMER · USGS SHAKEMAP GROUND-MOTION LIMITATIONS:
              </strong>
              Official USGS ShakeMap parameters (PGA, PGV, MMI) represent modeled terrestrial ground motion
              from regional seismic monitoring stations and empirical attenuation models. They may not represent
              actual offshore seafloor motion or subsea geotechnical conditions affecting submarine cables.
              Missing ShakeMap products are displayed as N/A without fabricated values. Keefer/Carter marine
              landslide thresholds are not applied to cable failure risk without appropriate scientific validation.
            </div>
          </section>
        )}

        {/* EVENT DETAILS PAGE */}
        {activePage === "event-details" && (
          <section id="event-details" className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">EVENT INTELLIGENCE</p>
                <h2>Earthquake Event Details</h2>
              </div>
            </div>

            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>USGS ID</th>
                    <th>EVENT TIME</th>
                    <th>LATITUDE</th>
                    <th>LONGITUDE</th>
                    <th>TSUNAMI</th>
                    <th>MMI</th>
                    <th>PGA (%g)</th>
                    <th>PGV (cm/s)</th>
                    <th>SHAKEMAP</th>
                  </tr>
                </thead>

                <tbody>
                  {assessments.map((event) => (
                    <tr
                      key={event.usgs_id}
                      onClick={() =>
                        setSelectedEarthquakeId(event.usgs_id)
                      }
                      style={{ cursor: "pointer" }}
                      className={
                        selectedEarthquakeId === event.usgs_id
                          ? "selected-row"
                          : ""
                      }
                    >
                      <td>{event.usgs_id}</td>
                      <td>{formatDate(event.event_time)}</td>
                      <td>{formatNumber(event.latitude, 4)}</td>
                      <td>{formatNumber(event.longitude, 4)}</td>

                      <td>
                        <span
                          className={
                            event.tsunami
                              ? "tsunami-yes"
                              : "tsunami-no"
                          }
                        >
                          {event.tsunami ? "YES" : "NO"}
                        </span>
                      </td>

                      <td>
                        {event.mmi != null ? (
                          <span style={{ fontWeight: 600, color: event.mmi >= 6 ? "#ff526e" : "#ffb547" }}>
                            {formatNumber(event.mmi, 1)}
                          </span>
                        ) : (
                          <span style={{ color: "#7fa8c0" }}>N/A</span>
                        )}
                      </td>

                      <td>
                        {event.pga != null ? (
                          <span>{formatNumber(event.pga, 2)}%g</span>
                        ) : (
                          <span style={{ color: "#7fa8c0" }}>N/A</span>
                        )}
                      </td>

                      <td>
                        {event.pgv != null ? (
                          <span>{formatNumber(event.pgv, 2)}</span>
                        ) : (
                          <span style={{ color: "#7fa8c0" }}>N/A</span>
                        )}
                      </td>

                      <td>
                        {event.shakemap_version != null ? (
                          <span style={{ color: "#16d9df", fontSize: "11px" }}>
                            v{event.shakemap_version}
                          </span>
                        ) : event.shakemap_available ? (
                          <span style={{ color: "#16d9df", fontSize: "11px" }}>
                            Available
                          </span>
                        ) : (
                          <span style={{ color: "#7fa8c0", fontSize: "11px" }}>
                            No Product
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedEarthquake && (
              <div
                style={{
                  marginTop: "24px",
                  padding: "20px 24px",
                  background: "rgba(10, 30, 45, 0.8)",
                  border: "1px solid #1c4e66",
                  borderRadius: "12px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "10px",
                    marginBottom: "16px",
                    borderBottom: "1px solid rgba(28, 78, 102, 0.5)",
                    paddingBottom: "10px",
                  }}
                >
                  <div>
                    <span style={{ color: "#16d9df", fontSize: "11px", letterSpacing: "1.5px", fontWeight: 700 }}>
                      OFFICIAL USGS SHAKEMAP GROUND-MOTION INTELLIGENCE
                    </span>
                    <h3 style={{ margin: "4px 0 0", color: "#e8f4fb" }}>
                      {selectedEarthquake.location} · {selectedEarthquake.usgs_id}
                    </h3>
                  </div>

                  {selectedEarthquake.shakemap_available ? (
                    <span
                      style={{
                        background: "rgba(6, 214, 160, 0.15)",
                        color: "#06d6a0",
                        padding: "4px 10px",
                        borderRadius: "6px",
                        fontSize: "11px",
                        border: "1px solid #06d6a0",
                        fontWeight: 700,
                      }}
                    >
                      ✓ OFFICIAL SHAKEMAP AVAILABLE {selectedEarthquake.shakemap_version ? `(v${selectedEarthquake.shakemap_version})` : ""}
                    </span>
                  ) : (
                    <span
                      style={{
                        background: "rgba(127, 168, 192, 0.15)",
                        color: "#9ac6d5",
                        padding: "4px 10px",
                        borderRadius: "6px",
                        fontSize: "11px",
                        border: "1px solid #7fa8c0",
                      }}
                    >
                      ShakeMap data unavailable
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: "14px",
                    marginBottom: "16px",
                  }}
                >
                  <div style={{ background: "rgba(6, 20, 32, 0.6)", padding: "12px 16px", borderRadius: "8px", border: "1px solid #1a4258" }}>
                    <small style={{ color: "#7fa8c0", fontSize: "10px", letterSpacing: "1px", display: "block" }}>
                      INSTRUMENTAL INTENSITY
                    </small>
                    <strong style={{ fontSize: selectedEarthquake.mmi != null ? "22px" : "14px", color: selectedEarthquake.mmi && selectedEarthquake.mmi >= 6 ? "#ff526e" : selectedEarthquake.mmi != null ? "#ffb547" : "#7fa8c0" }}>
                      {selectedEarthquake.mmi != null ? `MMI ${formatNumber(selectedEarthquake.mmi, 1)}` : "ShakeMap data unavailable"}
                    </strong>
                  </div>

                  <div style={{ background: "rgba(6, 20, 32, 0.6)", padding: "12px 16px", borderRadius: "8px", border: "1px solid #1a4258" }}>
                    <small style={{ color: "#7fa8c0", fontSize: "10px", letterSpacing: "1px", display: "block" }}>
                      PEAK ACCELERATION (PGA)
                    </small>
                    <strong style={{ fontSize: selectedEarthquake.pga != null ? "22px" : "14px", color: selectedEarthquake.pga != null ? "#25d9e8" : "#7fa8c0" }}>
                      {selectedEarthquake.pga != null ? `${formatNumber(selectedEarthquake.pga, 2)} %g` : "ShakeMap data unavailable"}
                    </strong>
                  </div>

                  <div style={{ background: "rgba(6, 20, 32, 0.6)", padding: "12px 16px", borderRadius: "8px", border: "1px solid #1a4258" }}>
                    <small style={{ color: "#7fa8c0", fontSize: "10px", letterSpacing: "1px", display: "block" }}>
                      PEAK VELOCITY (PGV)
                    </small>
                    <strong style={{ fontSize: selectedEarthquake.pgv != null ? "22px" : "14px", color: selectedEarthquake.pgv != null ? "#e0edf5" : "#7fa8c0" }}>
                      {selectedEarthquake.pgv != null ? `${formatNumber(selectedEarthquake.pgv, 2)} cm/s` : "ShakeMap data unavailable"}
                    </strong>
                  </div>

                  <div style={{ background: "rgba(6, 20, 32, 0.6)", padding: "12px 16px", borderRadius: "8px", border: "1px solid #1a4258" }}>
                    <small style={{ color: "#7fa8c0", fontSize: "10px", letterSpacing: "1px", display: "block" }}>
                      PRODUCT TIMESTAMP
                    </small>
                    <strong style={{ fontSize: "14px", color: "#c0d8e8", display: "block", marginTop: "4px" }}>
                      {selectedEarthquake.shakemap_timestamp ? formatDate(selectedEarthquake.shakemap_timestamp) : "ShakeMap data unavailable"}
                    </strong>
                  </div>
                </div>

                <div
                  style={{
                    padding: "12px 16px",
                    background: "rgba(8, 24, 38, 0.8)",
                    border: "1px solid #1c4b66",
                    borderLeft: "4px solid #ffb547",
                    borderRadius: "6px",
                    color: "#a8c8d8",
                    fontSize: "12px",
                    lineHeight: 1.6,
                  }}
                >
                  <strong style={{ color: "#ffc14d" }}>⚠️ Note on Offshore Seafloor Motion: </strong>
                  USGS ShakeMap parameters (PGA, PGV, MMI) are modeled primarily from land-based recording stations
                  and regional ground-motion prediction equations. They may not represent actual offshore seafloor
                  motion or subsea sediment amplification at submarine cable routes. Data is reported for regional
                  situational awareness; missing ShakeMaps are treated as N/A without fabricated values.
                </div>
              </div>
            )}
          </section>
        )}

        {/* GLOBAL MAP PAGE */}
        {activePage === "map" && (
          <section id="map" className="panel visualization-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">GEOSPATIAL INTELLIGENCE</p>
                <h2>Global Earthquake and Cable Exposure Map</h2>
              </div>
            </div>

            <EarthquakeMap />
          </section>
        )}

        {/* 3D SIMULATION PAGE */}
        {activePage === "simulation" && (
          <section
            id="simulation"
            className="panel visualization-panel"
          >
            <div className="section-heading">
              <div>
                <p className="eyebrow">INFRASTRUCTURE SIMULATION</p>
                <h2>3D Submarine Cable Simulation</h2>
              </div>
            </div>

            <div className="earthquake-selector">
              <label htmlFor="earthquake-select">
                SELECT EARTHQUAKE EVENT
              </label>

              <select
                id="earthquake-select"
                value={selectedEarthquake?.usgs_id ?? ""}
                onChange={(event) =>
                  setSelectedEarthquakeId(event.target.value)
                }
              >
                {assessments.map((event) => (
                  <option key={event.usgs_id} value={event.usgs_id}>
                    {event.location} · M{formatNumber(event.magnitude, 1)} ·{" "}
                    {event.cable_risk_category || "UNKNOWN"}
                  </option>
                ))}
              </select>
            </div>

            {selectedEarthquake && (
              <div className="selected-earthquake-summary">
                <p>
                  <strong>Location:</strong> {selectedEarthquake.location}
                </p>

                <p>
                  <strong>Magnitude:</strong>{" "}
                  {formatNumber(selectedEarthquake.magnitude, 1)}
                </p>

                <p>
                  <strong>Depth:</strong>{" "}
                  {formatNumber(selectedEarthquake.depth_km)} km
                </p>

                <p>
                  <strong>Nearest cable:</strong>{" "}
                  {selectedEarthquake.nearest_cable || "N/A"}
                </p>

                <p>
                  <strong>Cable distance:</strong>{" "}
                  {formatNumber(selectedEarthquake.cable_distance_km)} km
                </p>

                <p>
                  <strong>Cable risk:</strong>{" "}
                  {selectedEarthquake.cable_risk_category || "N/A"} (
                  {formatNumber(selectedEarthquake.cable_risk_score, 1)})
                </p>

                <p>
                  <strong>Tsunami status:</strong>{" "}
                  {selectedEarthquake.tsunami ? (
                    <span className="tsunami-yes">⚠️ YES (USGS Flagged)</span>
                  ) : (
                    <span className="tsunami-no">NO (Nominal Sea Level)</span>
                  )}
                </p>

                <p>
                  <strong>Ground motion (ShakeMap):</strong>{" "}
                  {selectedEarthquake.shakemap_available ? (
                    <span style={{ color: "#25d9e8" }}>
                      MMI {formatNumber(selectedEarthquake.mmi, 1)} · PGA {formatNumber(selectedEarthquake.pga, 2)}%g · PGV {formatNumber(selectedEarthquake.pgv, 2)} cm/s
                    </span>
                  ) : (
                    <span style={{ color: "#7fa8c0" }}>No USGS ShakeMap product available</span>
                  )}
                </p>
              </div>
            )}

            <CableSimulation3D
              selectedEarthquake={selectedEarthquake}
            />

            {/* PRECAUTIONS BELOW THE 3D SIMULATION */}
            <section
              id="precautions"
              className="recommendations-panel"
            >
              <div className="section-heading">
                <div>
                  <p className="eyebrow">SAFETY AND MITIGATION</p>
                  <h2>Precaution and Mitigation Recommendations</h2>

                  <p className="panel-description">
                    Suggested actions based on the selected earthquake's
                    cable-risk screening category.
                  </p>
                </div>
              </div>

              <div className="recommendations-content">
                <h3 className={`risk-${selectedRiskClass}`}>
                  Current Risk Category: {selectedRiskCategory}
                </h3>

                {selectedEarthquake && (
                  <div className="selected-event-details">
                    <p>
                      <strong>Location:</strong>{" "}
                      {selectedEarthquake.location}
                    </p>

                    <p>
                      <strong>Nearest cable:</strong>{" "}
                      {selectedEarthquake.nearest_cable || "N/A"}
                    </p>

                    <p>
                      <strong>Distance:</strong>{" "}
                      {formatNumber(selectedEarthquake.cable_distance_km)} km
                    </p>

                    <p>
                      <strong>Risk score:</strong>{" "}
                      {formatNumber(selectedEarthquake.cable_risk_score, 1)}
                    </p>
                  </div>
                )}

                <ul className="recommendations-grid">
                  {recommendations.map((item, index) => (
                    <li
                      key={index}
                      className={`risk-${selectedRiskClass}`}
                    >
                      {item}
                    </li>
                  ))}
                </ul>

                <p className="panel-description">
                  Note: These are preliminary screening recommendations,
                  not predictions or confirmation of actual cable failure.
                  Follow official alerts and engineering assessments from
                  cable operators.
                </p>
              </div>
            </section>
          </section>
        )}

        <footer>
          NEXUS ABYSS · ENVIRONMENTAL INTELLIGENCE FOR CONNECTED OCEANS
        </footer>
      </main>
    </div>
  );
}

export default App;
