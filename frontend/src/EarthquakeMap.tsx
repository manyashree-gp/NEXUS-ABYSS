
import { useEffect, useState } from "react";

import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";

import "leaflet/dist/leaflet.css";

const API_URL = "http://127.0.0.1:8000/api/v1/earthquakes";

// --------------------------------------------------
// TYPES
// --------------------------------------------------

interface EarthquakeProperties {
  usgs_id: string;
  magnitude: number;
  location: string;
  cable_name: string;
  distance_km: number;
  exposure_category: "HIGH" | "MODERATE" | "LOW";
}

interface EarthquakeFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: EarthquakeProperties;
}

interface CableProperties {
  id: number;
  cable_id: string;
  name: string;
  color: string;
}

interface CableFeature {
  type: "Feature";
  geometry: {
    type: "MultiLineString";
    coordinates: number[][][];
  };
  properties: CableProperties;
}

interface GeoJSONResponse<T> {
  type: "FeatureCollection";
  features: T[];
}

// --------------------------------------------------
// EXPOSURE COLORS
// --------------------------------------------------

function getExposureColor(category: string): string {
  switch (category) {
    case "HIGH":
      return "#ff4545";
    case "MODERATE":
      return "#ffb020";
    default:
      return "#20d6c2";
  }
}

// --------------------------------------------------
// AUTOMATIC MAP BOUNDS
// --------------------------------------------------

function FitMapBounds({
  features,
  cableFeatures,
}: {
  features: EarthquakeFeature[];
  cableFeatures: CableFeature[];
}) {
  const map = useMap();

  useEffect(() => {
    const allCoordinates: [number, number][] = [];

    features.forEach((feature) => {
      const [longitude, latitude] =
        feature.geometry.coordinates;

      if (
        Number.isFinite(longitude) &&
        Number.isFinite(latitude)
      ) {
        allCoordinates.push([latitude, longitude]);
      }
    });

    cableFeatures.forEach((cable) => {
      cable.geometry.coordinates.forEach((line) => {
        line.forEach(([longitude, latitude]) => {
          if (
            Number.isFinite(longitude) &&
            Number.isFinite(latitude)
          ) {
            allCoordinates.push([latitude, longitude]);
          }
        });
      });
    });

    if (allCoordinates.length > 0) {
      map.fitBounds(allCoordinates, {
        padding: [50, 50],
        maxZoom: 8,
        animate: true,
      });
    }
  }, [features, cableFeatures, map]);

  return null;
}

// --------------------------------------------------
// MAIN EARTHQUAKE MAP COMPONENT
// --------------------------------------------------

function EarthquakeMap() {
  const [features, setFeatures] =
    useState<EarthquakeFeature[]>([]);

  const [cableFeatures, setCableFeatures] =
    useState<CableFeature[]>([]);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");

  // --------------------------------------------------
  // FETCH MAP DATA
  // --------------------------------------------------

  useEffect(() => {
    const fetchMapData = async () => {
      try {
        setLoading(true);
        setError(null);

        const [earthquakeResponse, cableResponse] =
          await Promise.all([
            fetch(`${API_URL}/map-data`),
            fetch(`${API_URL}/cable-routes`),
          ]);

        if (!earthquakeResponse.ok) {
          throw new Error(
            `Earthquake API error: ${earthquakeResponse.status}`
          );
        }

        if (!cableResponse.ok) {
          throw new Error(
            `Cable API error: ${cableResponse.status}`
          );
        }

        const earthquakeData: GeoJSONResponse<EarthquakeFeature> =
          await earthquakeResponse.json();

        const cableData: GeoJSONResponse<CableFeature> =
          await cableResponse.json();

        setFeatures(earthquakeData.features || []);
        setCableFeatures(cableData.features || []);

      } catch (err) {
        console.error("Map data loading error:", err);

        setError(
          err instanceof Error
            ? err.message
            : "Unknown error occurred"
        );

      } finally {
        setLoading(false);
      }
    };

    fetchMapData();
  }, []);

  // --------------------------------------------------
  // SEARCH FILTERING
  // --------------------------------------------------

  const query = searchQuery.trim().toLowerCase();

  const filteredEarthquakes = features.filter((feature) => {
    const properties = feature.properties;

    return (
      properties.location?.toLowerCase().includes(query) ||
      properties.usgs_id?.toLowerCase().includes(query) ||
      properties.cable_name?.toLowerCase().includes(query)
    );
  });

  const filteredCables = cableFeatures.filter((cable) => {
    const properties = cable.properties;

    return (
      properties.name?.toLowerCase().includes(query) ||
      properties.cable_id?.toLowerCase().includes(query)
    );
  });

  // --------------------------------------------------
  // EXPOSURE COUNTS
  // --------------------------------------------------

  const highCount = features.filter(
    (feature) =>
      feature.properties.exposure_category === "HIGH"
  ).length;

  const moderateCount = features.filter(
    (feature) =>
      feature.properties.exposure_category === "MODERATE"
  ).length;

  const lowCount = features.filter(
    (feature) =>
      feature.properties.exposure_category === "LOW"
  ).length;

  // --------------------------------------------------
  // LOADING STATE
  // --------------------------------------------------

  if (loading) {
    return (
      <section className="map-section">
        <p className="map-status">
          Loading earthquake and submarine cable data...
        </p>
      </section>
    );
  }

  // --------------------------------------------------
  // ERROR STATE
  // --------------------------------------------------

  if (error) {
    return (
      <section className="map-section">
        <p className="map-error">
          Unable to load map: {error}
        </p>
        <p>Check that your FastAPI backend is running.</p>
      </section>
    );
  }

  // --------------------------------------------------
  // MAP UI
  // --------------------------------------------------

  return (
    <section className="map-section">

      {/* MAP HEADER */}

      <div className="map-heading">
        <div>
          <p className="section-label">
            GEOSPATIAL INTELLIGENCE
          </p>

          <h2>
            Global Earthquake and Cable Exposure Map
          </h2>

          <p className="map-description">
            Explore global earthquake events and their
            relationship with submarine communication cable routes.
          </p>
        </div>

        <div className="map-total">
          <strong>{features.length}</strong>
          <span>Mapped events</span>
        </div>
      </div>

      {/* SEARCH BAR */}

      <div
        className="map-search"
        style={{
          display: "flex",
          gap: "10px",
          margin: "20px 0",
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <input
          type="text"
          value={searchQuery}
          onChange={(event) =>
            setSearchQuery(event.target.value)
          }
          placeholder="Search earthquake location, USGS ID or cable name..."
          aria-label="Search earthquakes and submarine cables"
          style={{
            flex: "1",
            minWidth: "220px",
            padding: "13px 16px",
            borderRadius: "10px",
            border: "1px solid #24516a",
            background: "#102b3c",
            color: "#ffffff",
            outline: "none",
            fontSize: "14px",
          }}
        />

        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            style={{
              padding: "13px 18px",
              borderRadius: "10px",
              border: "1px solid #24516a",
              background: "#17394d",
              color: "#ffffff",
              cursor: "pointer",
            }}
          >
            Clear
          </button>
        )}
      </div>

      {/* SEARCH RESULTS */}

      {query && (
        <div
          style={{
            color: "#20d6c2",
            fontSize: "13px",
            marginBottom: "15px",
          }}
        >
          Showing {filteredEarthquakes.length} matching
          earthquake events and {filteredCables.length}
          matching cable routes.
        </div>
      )}

      {/* EXPOSURE SUMMARY */}

      <div className="exposure-summary">
        <div className="exposure-item">
          <span className="legend-dot high-dot"></span>
          <span>HIGH: {highCount}</span>
        </div>

        <div className="exposure-item">
          <span className="legend-dot moderate-dot"></span>
          <span>MODERATE: {moderateCount}</span>
        </div>

        <div className="exposure-item">
          <span className="legend-dot low-dot"></span>
          <span>LOW: {lowCount}</span>
        </div>
      </div>

      {/* MAP LEGEND */}

      <div className="map-legend">
        <div className="map-legend-item">
          <span className="legend-dot high-dot"></span>
          Earthquake: High exposure
        </div>

        <div className="map-legend-item">
          <span className="legend-dot moderate-dot"></span>
          Earthquake: Moderate exposure
        </div>

        <div className="map-legend-item">
          <span className="legend-dot low-dot"></span>
          Earthquake: Low exposure
        </div>

        <div className="map-legend-item">
          <span className="cable-legend-line"></span>
          Submarine cable routes
        </div>
      </div>

      {/* MAP OR NO RESULTS MESSAGE */}

      {query &&
      filteredEarthquakes.length === 0 &&
      filteredCables.length === 0 ? (

        <div
          style={{
            padding: "45px 20px",
            textAlign: "center",
            background: "#102b3c",
            border: "1px solid #24516a",
            borderRadius: "12px",
            color: "#ffffff",
          }}
        >
          <div style={{ fontSize: "36px", marginBottom: "12px" }}>
            <span role="img" aria-label="Search">
              🔍
            </span>
          </div>

          <h3 style={{ color: "#20d6c2" }}>
            No Matching Results Found
          </h3>

          <p>
            We couldn't find an earthquake or submarine cable
            matching "{searchQuery}".
          </p>

          <p>
            Try another earthquake location, USGS ID,
            or submarine cable name.
          </p>

          <button
            type="button"
            onClick={() => setSearchQuery("")}
            style={{
              padding: "10px 20px",
              marginTop: "12px",
              background: "#20d6c2",
              color: "#061522",
              border: "none",
              borderRadius: "8px",
              cursor: "pointer",
              fontWeight: "bold",
            }}
          >
            Clear Search
          </button>
        </div>

      ) : (

        /* INTERACTIVE MAP */

        <div className="earthquake-map-container">

          <MapContainer
            center={[15, 0]}
            zoom={2}
            scrollWheelZoom={true}
            className="earthquake-map"
          >

            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
            />

            {/* AUTOMATIC ZOOM */}

            <FitMapBounds
              features={filteredEarthquakes}
              cableFeatures={filteredCables}
            />

            {/* SUBMARINE CABLE ROUTES */}

            {filteredCables.map((cable) => {
              const cableColor =
                /^#[0-9A-Fa-f]{6}$/.test(
                  cable.properties.color || ""
                )
                  ? cable.properties.color
                  : "#00a6ff";

              return cable.geometry.coordinates.map(
                (line, lineIndex) => {
                  const positions = line
                    .filter(
                      (point) =>
                        Number.isFinite(point[0]) &&
                        Number.isFinite(point[1])
                    )
                    .map(
                      ([longitude, latitude]) =>
                        [latitude, longitude] as [number, number]
                    );

                  if (positions.length < 2) {
                    return null;
                  }

                  return (
                    <Polyline
                      key={`${cable.properties.id}-${lineIndex}`}
                      positions={positions}
                      pathOptions={{
                        color: cableColor,
                        weight: 1.5,
                        opacity: 0.55,
                        lineCap: "round",
                        lineJoin: "round",
                      }}
                    >
                      <Popup>
                        <div className="map-popup">
                          <h3>
                            {cable.properties.name}
                          </h3>

                          <p>
                            <strong>Cable ID:</strong>{" "}
                            {cable.properties.cable_id}
                          </p>

                          <p>
                            <strong>Route:</strong>{" "}
                            Submarine communication cable
                          </p>
                        </div>
                      </Popup>
                    </Polyline>
                  );
                }
              );
            })}

            {/* EARTHQUAKE MARKERS */}

            {filteredEarthquakes.map((feature) => {
              const [longitude, latitude] =
                feature.geometry.coordinates;

              const properties = feature.properties;

              const markerColor = getExposureColor(
                properties.exposure_category
              );

              return (
                <CircleMarker
                  key={properties.usgs_id}
                  center={[latitude, longitude]}
                  radius={Math.max(
                    5,
                    properties.magnitude * 1.5
                  )}
                  pathOptions={{
                    color: markerColor,
                    fillColor: markerColor,
                    fillOpacity: 0.8,
                    weight: 1.5,
                  }}
                >
                  <Popup>
                    <div className="map-popup">
                      <h3>
                        {properties.location}
                      </h3>

                      <p>
                        <strong>Magnitude:</strong>{" "}
                        {properties.magnitude}
                      </p>

                      <p>
                        <strong>Nearest cable:</strong>{" "}
                        {properties.cable_name}
                      </p>

                      <p>
                        <strong>Cable distance:</strong>{" "}
                        {Number(
                          properties.distance_km
                        ).toFixed(2)} km
                      </p>

                      <p>
                        <strong>Exposure:</strong>{" "}
                        <span
                          style={{
                            color: markerColor,
                            fontWeight: "bold",
                          }}
                        >
                          {properties.exposure_category}
                        </span>
                      </p>

                      <p>
                        <strong>USGS ID:</strong>{" "}
                        {properties.usgs_id}
                      </p>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}

          </MapContainer>

        </div>
      )}

      {/* MAP INFORMATION */}

      <div className="map-information">
        <div>
          <strong>{features.length}</strong>
          <span>Earthquake events</span>
        </div>

        <div>
          <strong>{cableFeatures.length}</strong>
          <span>Cable route features</span>
        </div>
      </div>

      {/* DISCLAIMER */}

      <p className="map-note">
        Note: Exposure categories indicate distance-based
        screening levels, not confirmed submarine cable damage.
        Cable route geometry is approximate and is not intended
        for navigation or engineering decisions.
      </p>

    </section>
  );
}

export default EarthquakeMap;
