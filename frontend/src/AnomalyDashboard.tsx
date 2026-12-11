import React, { useState, useMemo } from "react";

export interface AnomalyRecord {
  usgs_id: string;
  earthquake_location: string;
  magnitude: number | null;
  depth: number | null;
  depth_km: number | null;
  cable_distance: number | null;
  distance_km: number | null;
  tsunami: boolean;
  tsunami_status: boolean;
  anomaly_score: number;
  threat_level: "NORMAL" | "ELEVATED" | "CRITICAL" | string;
  is_anomaly: boolean;
  cable_name?: string | null;
  event_time?: string | null;
}

interface AnomalyDashboardProps {
  anomalies: AnomalyRecord[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onSelectEarthquake?: (usgsId: string) => void;
  onNavigateToSimulation?: () => void;
}

function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "N/A";
  }
  return value.toFixed(digits);
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "N/A";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "N/A" : date.toLocaleString();
}

type ThreatFilter = "ALL" | "ANOMALIES_ONLY" | "CRITICAL" | "ELEVATED" | "NORMAL";
type SortField = "score_desc" | "score_asc" | "magnitude_desc" | "distance_asc" | "time_desc";

export const AnomalyDashboard: React.FC<AnomalyDashboardProps> = ({
  anomalies,
  loading,
  error,
  onRefresh,
  onSelectEarthquake,
  onNavigateToSimulation,
}) => {
  const [searchTerm, setSearchTerm] = useState("");
  const [threatFilter, setThreatFilter] = useState<ThreatFilter>("ALL");
  const [sortBy, setSortBy] = useState<SortField>("score_desc");

  // Summary Metrics
  const metrics = useMemo(() => {
    const total = anomalies.length;
    const anomalousCount = anomalies.filter((a) => a.is_anomaly).length;
    const normalCount = total - anomalousCount;
    const criticalCount = anomalies.filter((a) => a.threat_level === "CRITICAL").length;
    const elevatedCount = anomalies.filter((a) => a.threat_level === "ELEVATED").length;
    const normalThreatCount = anomalies.filter((a) => a.threat_level === "NORMAL").length;

    const scores = anomalies.map((a) => a.anomaly_score);
    const avgScore = total > 0 ? scores.reduce((sum, s) => sum + s, 0) / total : 0;
    const maxScore = total > 0 ? Math.max(...scores) : 0;

    return {
      total,
      anomalousCount,
      normalCount,
      criticalCount,
      elevatedCount,
      normalThreatCount,
      avgScore,
      maxScore,
    };
  }, [anomalies]);

  // Filtered and Sorted Records
  const filteredRecords = useMemo(() => {
    return anomalies
      .filter((record) => {
        // Text search filter
        if (searchTerm.trim()) {
          const query = searchTerm.toLowerCase();
          const matchLoc = record.earthquake_location?.toLowerCase().includes(query) ?? false;
          const matchId = record.usgs_id?.toLowerCase().includes(query) ?? false;
          const matchCable = record.cable_name?.toLowerCase().includes(query) ?? false;
          if (!matchLoc && !matchId && !matchCable) {
            return false;
          }
        }

        // Threat / Anomaly filter
        if (threatFilter === "ANOMALIES_ONLY") {
          return record.is_anomaly;
        }
        if (threatFilter === "CRITICAL") {
          return record.threat_level === "CRITICAL";
        }
        if (threatFilter === "ELEVATED") {
          return record.threat_level === "ELEVATED";
        }
        if (threatFilter === "NORMAL") {
          return record.threat_level === "NORMAL";
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === "score_desc") {
          return b.anomaly_score - a.anomaly_score;
        }
        if (sortBy === "score_asc") {
          return a.anomaly_score - b.anomaly_score;
        }
        if (sortBy === "magnitude_desc") {
          return (b.magnitude ?? 0) - (a.magnitude ?? 0);
        }
        if (sortBy === "distance_asc") {
          return (a.distance_km ?? a.cable_distance ?? 999999) - (b.distance_km ?? b.cable_distance ?? 999999);
        }
        if (sortBy === "time_desc") {
          const tA = a.event_time ? new Date(a.event_time).getTime() : 0;
          const tB = b.event_time ? new Date(b.event_time).getTime() : 0;
          return tB - tA;
        }
        return 0;
      });
  }, [anomalies, searchTerm, threatFilter, sortBy]);

  return (
    <section className="panel anomaly-intelligence-panel">
      {/* Section Header */}
      <div className="section-heading">
        <div>
          <p className="eyebrow">MACHINE LEARNING · ISOLATION FOREST INFERENCE</p>
          <h2>Seismic–Cable Risk Anomaly Detection</h2>
          <p className="panel-description">
            Unsupervised multi-dimensional outlier detection trained on magnitude, hypocentral depth, subsea cable distance, and tsunami triggers.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span className="record-count">{metrics.total} ANALYSED</span>
          <button
            className="refresh-button"
            onClick={onRefresh}
            disabled={loading}
            title="Reload ML anomaly detections"
          >
            {loading ? "Scoring..." : "↻ Refresh ML"}
          </button>
        </div>
      </div>

      {/* Metric Summary Cards */}
      <div className="anomaly-metrics-grid">
        <div className="anomaly-stat-card total-card">
          <small>TOTAL ANALYSED</small>
          <h3>{loading ? "..." : metrics.total}</h3>
          <span>Earthquakes Scored by ML</span>
        </div>

        <div className="anomaly-stat-card anomalous-card">
          <small>ANOMALIES FLAGGED</small>
          <h3 style={{ color: "#ff526e" }}>{loading ? "..." : metrics.anomalousCount}</h3>
          <span>
            {metrics.total > 0
              ? `${((metrics.anomalousCount / metrics.total) * 100).toFixed(1)}% Multi-D Outliers`
              : "0% Outliers"}
          </span>
        </div>

        <div className="anomaly-stat-card critical-card">
          <small>CRITICAL THREATS</small>
          <h3 style={{ color: "#ff4d6d" }}>{loading ? "..." : metrics.criticalCount}</h3>
          <span>Score ≥ 0.70 & Outlier</span>
        </div>

        <div className="anomaly-stat-card elevated-card">
          <small>ELEVATED THREATS</small>
          <h3 style={{ color: "#ffb547" }}>{loading ? "..." : metrics.elevatedCount}</h3>
          <span>Score ≥ 0.50 or Outlier</span>
        </div>

        <div className="anomaly-stat-card normal-card">
          <small>NORMAL INLIERS</small>
          <h3 style={{ color: "#00e5a8" }}>{loading ? "..." : metrics.normalCount}</h3>
          <span>Baseline Distribution</span>
        </div>
      </div>

      {/* Error State Banner */}
      {error && (
        <div className="error-banner" style={{ margin: "20px 0" }}>
          <strong>Anomaly Detection API Error:</strong> {error}
          <p>The Isolation Forest backend may be unavailable or still loading.</p>
          <button onClick={onRefresh} style={{ marginTop: "10px" }}>
            ↻ Retry Analysis
          </button>
        </div>
      )}

      {/* Loading State Banner */}
      {loading && (
        <div className="loading-banner" style={{ padding: "24px", textAlign: "center", color: "#25d9e8" }}>
          <span className="status-dot pulse" style={{ marginRight: "10px" }}></span>
          Running Isolation Forest scoring across seismic-cable feature vectors...
        </div>
      )}

      {/* Search and Filter Controls */}
      {!loading && !error && (
        <>
          <div className="anomaly-controls-bar">
            {/* Search Input */}
            <div className="search-box-wrapper">
              <span className="search-icon">🔍</span>
              <input
                type="text"
                className="anomaly-search-input"
                placeholder="Search by location, USGS ID, cable name..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              {searchTerm && (
                <button
                  className="search-clear-btn"
                  onClick={() => setSearchTerm("")}
                  title="Clear search"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Filter Pills */}
            <div className="threat-filter-group">
              <button
                type="button"
                className={`filter-pill ${threatFilter === "ALL" ? "active" : ""}`}
                onClick={() => setThreatFilter("ALL")}
              >
                All ({metrics.total})
              </button>

              <button
                type="button"
                className={`filter-pill ${threatFilter === "ANOMALIES_ONLY" ? "active anomalous" : ""}`}
                onClick={() => setThreatFilter("ANOMALIES_ONLY")}
              >
                ⚠️ Outliers ({metrics.anomalousCount})
              </button>

              <button
                type="button"
                className={`filter-pill ${threatFilter === "CRITICAL" ? "active critical" : ""}`}
                onClick={() => setThreatFilter("CRITICAL")}
              >
                Critical ({metrics.criticalCount})
              </button>

              <button
                type="button"
                className={`filter-pill ${threatFilter === "ELEVATED" ? "active elevated" : ""}`}
                onClick={() => setThreatFilter("ELEVATED")}
              >
                Elevated ({metrics.elevatedCount})
              </button>

              <button
                type="button"
                className={`filter-pill ${threatFilter === "NORMAL" ? "active normal" : ""}`}
                onClick={() => setThreatFilter("NORMAL")}
              >
                Normal ({metrics.normalThreatCount})
              </button>
            </div>

            {/* Sort Selector */}
            <div className="sort-selector-wrapper">
              <label htmlFor="anomaly-sort-select">SORT BY:</label>
              <select
                id="anomaly-sort-select"
                className="anomaly-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortField)}
              >
                <option value="score_desc">Highest Anomaly Score</option>
                <option value="score_asc">Lowest Anomaly Score</option>
                <option value="magnitude_desc">Highest Magnitude</option>
                <option value="distance_asc">Closest Cable Proximity</option>
                <option value="time_desc">Most Recent Event</option>
              </select>
            </div>
          </div>

          {/* Search Result Count */}
          <div style={{ margin: "10px 0 16px", fontSize: "12px", color: "#8caec3", display: "flex", justifyContent: "space-between" }}>
            <span>
              Showing <strong>{filteredRecords.length}</strong> of <strong>{metrics.total}</strong> records
              {searchTerm && ` matching "${searchTerm}"`}
              {threatFilter !== "ALL" && ` [Filter: ${threatFilter}]`}
            </span>
            {filteredRecords.length > 0 && (
              <span>Highest Score in View: <strong>{formatNumber(filteredRecords[0]?.anomaly_score, 4)}</strong></span>
            )}
          </div>

          {/* Searchable Records Table */}
          <div className="table-wrapper">
            <table className="assessment-table anomaly-table">
              <thead>
                <tr>
                  <th>EVENT TIME / ID</th>
                  <th>EARTHQUAKE LOCATION</th>
                  <th>MAGNITUDE</th>
                  <th>DEPTH</th>
                  <th>NEAREST CABLE</th>
                  <th>CABLE DISTANCE</th>
                  <th>TSUNAMI</th>
                  <th>ANOMALY SCORE</th>
                  <th>THREAT LEVEL</th>
                  <th>STATUS</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {filteredRecords.map((item) => {
                  const depthVal = item.depth_km ?? item.depth;
                  const distVal = item.distance_km ?? item.cable_distance;
                  const tsunamiVal = item.tsunami_status ?? item.tsunami;
                  const threatClass = item.threat_level.toLowerCase();

                  return (
                    <tr
                      key={item.usgs_id}
                      className={item.is_anomaly ? "anomaly-row-flagged" : ""}
                    >
                      {/* Time & ID */}
                      <td>
                        <small style={{ color: "#8caec3", display: "block" }}>
                          {formatDate(item.event_time)}
                        </small>
                        <span style={{ fontSize: "11px", color: "#35d6e5", fontFamily: "monospace" }}>
                          {item.usgs_id}
                        </span>
                      </td>

                      {/* Location */}
                      <td>
                        <strong style={{ color: "#e8f4fb" }}>
                          {item.earthquake_location || "Unknown Location"}
                        </strong>
                      </td>

                      {/* Magnitude */}
                      <td>
                        <span
                          style={{
                            fontWeight: 700,
                            color:
                              (item.magnitude ?? 0) >= 6.5
                                ? "#ff526e"
                                : (item.magnitude ?? 0) >= 5.0
                                  ? "#ffb547"
                                  : "#25d9e8",
                          }}
                        >
                          M{formatNumber(item.magnitude, 1)}
                        </span>
                      </td>

                      {/* Depth */}
                      <td>
                        <span>{formatNumber(depthVal, 1)} km</span>
                      </td>

                      {/* Nearest Cable */}
                      <td>
                        <span style={{ color: "#c2d9e8" }}>
                          {item.cable_name || "N/A"}
                        </span>
                      </td>

                      {/* Cable Distance */}
                      <td>
                        <strong
                          style={{
                            color:
                              (distVal ?? 999) < 25
                                ? "#ff526e"
                                : (distVal ?? 999) < 50
                                  ? "#ffb547"
                                  : "#e8f4fb",
                          }}
                        >
                          {formatNumber(distVal, 1)} km
                        </strong>
                      </td>

                      {/* Tsunami Status */}
                      <td>
                        {tsunamiVal ? (
                          <span className="tsunami-yes" style={{ padding: "3px 8px", fontSize: "11px" }}>
                            ⚠️ YES
                          </span>
                        ) : (
                          <span className="tsunami-no" style={{ fontSize: "11px" }}>
                            NO
                          </span>
                        )}
                      </td>

                      {/* Anomaly Score */}
                      <td>
                        <div className="anomaly-score-cell">
                          <span
                            className="anomaly-score-text"
                            style={{
                              fontWeight: 700,
                              color:
                                item.anomaly_score >= 0.70
                                  ? "#ff4d6d"
                                  : item.anomaly_score >= 0.50
                                    ? "#ffb547"
                                    : "#25d9e8",
                            }}
                          >
                            {formatNumber(item.anomaly_score, 4)}
                          </span>
                          <div className="score-meter-bar-bg">
                            <div
                              className={`score-meter-bar-fill ${threatClass}`}
                              style={{ width: `${Math.min(100, Math.max(4, item.anomaly_score * 100))}%` }}
                            ></div>
                          </div>
                        </div>
                      </td>

                      {/* Threat Level */}
                      <td>
                        <span className={`threat-badge ${threatClass}`}>
                          {item.threat_level}
                        </span>
                      </td>

                      {/* Is Anomaly Decision */}
                      <td>
                        {item.is_anomaly ? (
                          <span className="anomaly-pill anomaly">
                            ⚠️ OUTLIER
                          </span>
                        ) : (
                          <span className="anomaly-pill inlier">
                            NORMAL
                          </span>
                        )}
                      </td>

                      {/* Action */}
                      <td>
                        <button
                          className="action-simulate-btn"
                          onClick={() => {
                            if (onSelectEarthquake) {
                              onSelectEarthquake(item.usgs_id);
                            }
                            if (onNavigateToSimulation) {
                              onNavigateToSimulation();
                            }
                          }}
                          title="Inspect in 3D Ocean Simulation"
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

          {/* Empty State */}
          {filteredRecords.length === 0 && (
            <div className="empty-state-box" style={{ padding: "40px", textAlign: "center", color: "#8caec3" }}>
              <p style={{ fontSize: "18px", margin: "0 0 8px", color: "#c2d9e8" }}>No Anomaly Records Found</p>
              <p style={{ fontSize: "13px", margin: 0 }}>
                No events match your current filter criteria: <em>"{searchTerm || threatFilter}"</em>.
              </p>
              <button
                onClick={() => {
                  setSearchTerm("");
                  setThreatFilter("ALL");
                }}
                style={{
                  marginTop: "16px",
                  padding: "8px 16px",
                  background: "#163a50",
                  border: "1px solid #25d9e8",
                  color: "#25d9e8",
                  borderRadius: "6px",
                  cursor: "pointer",
                }}
              >
                Reset Filters
              </button>
            </div>
          )}

          {/* Model Explanation Card */}
          <div
            style={{
              marginTop: "24px",
              padding: "16px 20px",
              background: "rgba(10, 26, 42, 0.75)",
              border: "1px solid #1c4b66",
              borderLeft: "4px solid #25d9e8",
              borderRadius: "8px",
              color: "#b8dce8",
              fontSize: "12px",
              lineHeight: 1.6,
            }}
          >
            <strong style={{ color: "#25d9e8", display: "block", marginBottom: "4px" }}>
              🤖 ISOLATION FOREST MULTI-DIMENSIONAL ANOMALY ARCHITECTURE:
            </strong>
            The Isolation Forest model isolates rare, non-linear combinations of seismic magnitude, hypocentral depth (log1p),
            geodesic distance to subsea cables (log1p), and tsunami indicators. Threat levels:
            <span style={{ color: "#ff4d6d", fontWeight: 700 }}> CRITICAL</span> (anomalies with score ≥ 0.70),
            <span style={{ color: "#ffb547", fontWeight: 700 }}> ELEVATED</span> (outliers or score ≥ 0.50), and
            <span style={{ color: "#00e5a8", fontWeight: 700 }}> NORMAL</span> (baseline inliers).
            This ML layer provides complementary predictive screening alongside deterministic physical risk indices.
          </div>
        </>
      )}
    </section>
  );
};
