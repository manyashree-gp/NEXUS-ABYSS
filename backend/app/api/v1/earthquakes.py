from typing import Optional, List
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import text

from app.core.database import get_db
from app.models.ingestion import EarthquakeEvent
from app.models.shakemap import EarthquakeShakeMap
from app.services.risk_engine import (
    calculate_earthquake_hazard,
    calculate_cable_failure_risk,
)
from app.services.live_ingestion import sync_live_usgs_earthquakes
from app.services.shakemap_service import (
    get_or_sync_shakemap,
    sync_batch_shakemaps,
    SHAKEMAP_DISCLAIMER,
)
from app.services.anomaly_service import anomaly_detector


router = APIRouter(
    prefix="/earthquakes",
    tags=["Earthquakes"]
)


# --------------------------------------------------
# 1. GET ALL EARTHQUAKES
# --------------------------------------------------

@router.get("/")
def get_earthquakes(
    limit: int = 100,
    db: Session = Depends(get_db)
):
    """Retrieve earthquake observations."""

    if limit < 1 or limit > 1000:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 1000"
        )

    events = (
        db.query(EarthquakeEvent)
        .order_by(EarthquakeEvent.event_time.desc())
        .limit(limit)
        .all()
    )

    return [
        {
            "usgs_id": event.usgs_id,
            "magnitude": event.magnitude,
            "place": event.place,
            "latitude": event.latitude,
            "longitude": event.longitude,
            "depth_km": event.depth_km,
            "event_time": (
                event.event_time.isoformat()
                if event.event_time else None
            ),
            "tsunami": event.tsunami,
            "event_url": event.event_url
        }
        for event in events
    ]


# --------------------------------------------------
# 2. GET EARTHQUAKE COUNT
# --------------------------------------------------

@router.get("/count")
def get_earthquake_count(
    db: Session = Depends(get_db)
):
    """Return total stored earthquake events."""

    return {
        "total_earthquakes": db.query(EarthquakeEvent).count()
    }


# --------------------------------------------------
# 3. GET EARTHQUAKE-CABLE EXPOSURE
# --------------------------------------------------

@router.get("/cable-exposure")
def get_earthquake_cable_exposure(
    limit: int = 100,
    db: Session = Depends(get_db)
):
    """Retrieve earthquake proximity to submarine cables."""

    if limit < 1 or limit > 1000:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 1000"
        )

    query = text("""
        SELECT
            usgs_id,
            magnitude,
            earthquake_location,
            event_time,
            cable_name,
            distance_km,
            exposure_category
        FROM public.earthquake_cable_exposure
        ORDER BY distance_km ASC
        LIMIT :limit
    """)

    result = db.execute(query, {"limit": limit})

    return [
        {
            "usgs_id": row.usgs_id,
            "magnitude": row.magnitude,
            "earthquake_location": row.earthquake_location,
            "event_time": (
                row.event_time.isoformat()
                if row.event_time else None
            ),
            "cable_name": row.cable_name,
            "distance_km": float(row.distance_km),
            "exposure_category": row.exposure_category
        }
        for row in result
    ]


# --------------------------------------------------
# 4. GET EARTHQUAKE GEOJSON FOR MAP
# --------------------------------------------------

@router.get("/map-data")
def get_earthquake_map_data(
    limit: int = 100,
    db: Session = Depends(get_db)
):
    """Return earthquake exposure data as GeoJSON."""

    if limit < 1 or limit > 1000:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 1000"
        )

    query = text("""
        WITH target_events AS (
            SELECT
                usgs_id,
                magnitude,
                place,
                geom,
                event_time
            FROM public.earthquake_events
            WHERE geom IS NOT NULL
            ORDER BY event_time DESC
            LIMIT :limit
        )
        SELECT
            e.usgs_id,
            e.magnitude,
            e.place AS earthquake_location,
            v.cable_name,
            v.distance_km,
            v.exposure_category,
            ST_AsGeoJSON(e.geom)::json AS geometry
        FROM target_events e
        JOIN public.earthquake_cable_exposure v
            ON e.usgs_id = v.usgs_id
        ORDER BY e.event_time DESC
    """)

    result = db.execute(query, {"limit": limit})

    features = []

    for row in result:
        features.append({
            "type": "Feature",
            "geometry": row.geometry,
            "properties": {
                "usgs_id": row.usgs_id,
                "magnitude": row.magnitude,
                "location": row.earthquake_location,
                "cable_name": row.cable_name,
                "distance_km": float(row.distance_km),
                "exposure_category": row.exposure_category
            }
        })

    return {
        "type": "FeatureCollection",
        "features": features
    }


# --------------------------------------------------
# 5. GET SUBMARINE CABLE ROUTES FOR GLOBAL MAP
# --------------------------------------------------

@router.get("/cable-routes")
def get_submarine_cable_routes(
    db: Session = Depends(get_db)
):
    """Return submarine cable routes as GeoJSON."""

    query = text("""
        SELECT
            id,
            cable_id,
            name,
            color,
            ST_AsGeoJSON(geom)::json AS geometry
        FROM public.submarine_cables
        WHERE geom IS NOT NULL
        ORDER BY name
    """)

    result = db.execute(query)

    features = []

    for row in result:
        features.append({
            "type": "Feature",
            "geometry": row.geometry,
            "properties": {
                "id": row.id,
                "cable_id": row.cable_id,
                "name": row.name,
                "color": row.color
            }
        })

    return {
        "type": "FeatureCollection",
        "features": features
    }


# --------------------------------------------------
# 6. EARTHQUAKE HAZARD AND CABLE RISK ASSESSMENT
# --------------------------------------------------

@router.get("/hazard-assessment")
def get_earthquake_hazard_assessment(
    limit: int = 100,
    db: Session = Depends(get_db)
):
    """
    Calculate earthquake hazard and cable risk screening.

    These scores are preliminary screening indices,
    not probabilities of submarine cable failure.
    Includes official USGS ShakeMap ground-motion parameters (PGA, PGV, MMI)
    when available, with appropriate scientific offshore disclaimers.
    """

    if limit < 1 or limit > 1000:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 1000"
        )

    # Primary query with LEFT JOIN on earthquake_shakemaps and CTE optimization
    primary_query = text("""
        WITH target_events AS (
            SELECT * FROM public.earthquake_events ORDER BY event_time DESC LIMIT :limit
        )
        SELECT
            e.usgs_id,
            e.magnitude,
            e.place,
            e.latitude,
            e.longitude,
            e.depth_km,
            e.event_time,
            e.tsunami,
            v.cable_name,
            v.distance_km,
            v.exposure_category,
            s.pga,
            s.pgv,
            s.mmi,
            s.shakemap_available,
            s.product_version AS shakemap_version,
            s.process_timestamp AS shakemap_process_time,
            s.update_time AS shakemap_update_time
        FROM target_events e
        LEFT JOIN public.earthquake_cable_exposure v
            ON e.usgs_id = v.usgs_id
        LEFT JOIN public.earthquake_shakemaps s
            ON e.usgs_id = s.usgs_id
        ORDER BY e.event_time DESC
    """)

    try:
        result = db.execute(primary_query, {"limit": limit})
    except Exception:
        db.rollback()
        # Resilient fallback if earthquake_shakemaps table is not yet migrated
        fallback_query = text("""
            WITH target_events AS (
                SELECT * FROM public.earthquake_events ORDER BY event_time DESC LIMIT :limit
            )
            SELECT
                e.usgs_id,
                e.magnitude,
                e.place,
                e.latitude,
                e.longitude,
                e.depth_km,
                e.event_time,
                e.tsunami,
                v.cable_name,
                v.distance_km,
                v.exposure_category,
                NULL AS pga,
                NULL AS pgv,
                NULL AS mmi,
                FALSE AS shakemap_available,
                NULL AS shakemap_version,
                NULL AS shakemap_process_time,
                NULL AS shakemap_update_time
            FROM target_events e
            LEFT JOIN public.earthquake_cable_exposure v
                ON e.usgs_id = v.usgs_id
            ORDER BY e.event_time DESC
        """)
        result = db.execute(fallback_query, {"limit": limit})

    assessments = []

    for row in result:

        # Earthquake hazard assessment (formula preserved exactly)
        hazard = calculate_earthquake_hazard(
            magnitude=row.magnitude,
            depth_km=row.depth_km,
            tsunami=row.tsunami
        )

        # Cable risk assessment (formula preserved exactly)
        cable_risk = None

        if row.distance_km is not None:
            cable_risk = calculate_cable_failure_risk(
                magnitude=row.magnitude,
                depth_km=row.depth_km,
                tsunami=row.tsunami,
                cable_distance_km=float(row.distance_km)
            )

        # Parse ShakeMap fields safely without generating fabricated values
        pga_val = float(row.pga) if row.pga is not None else None
        pgv_val = float(row.pgv) if row.pgv is not None else None
        mmi_val = float(row.mmi) if row.mmi is not None else None
        sm_avail = bool(row.shakemap_available) if row.shakemap_available is not None else False
        sm_ver = row.shakemap_version
        sm_time = (
            row.shakemap_process_time.isoformat()
            if row.shakemap_process_time
            else (
                row.shakemap_update_time.isoformat()
                if row.shakemap_update_time
                else None
            )
        )

        assessments.append({
            "usgs_id": row.usgs_id,
            "location": row.place,
            "magnitude": row.magnitude,
            "depth_km": row.depth_km,
            "latitude": row.latitude,
            "longitude": row.longitude,

            "event_time": (
                row.event_time.isoformat()
                if row.event_time else None
            ),

            "tsunami": row.tsunami,

            # Earthquake hazard
            "hazard_score": hazard["hazard_score"],
            "hazard_category": hazard["hazard_category"],

            # Nearest submarine cable
            "nearest_cable": row.cable_name,
            "cable_distance_km": (
                float(row.distance_km)
                if row.distance_km is not None else None
            ),
            "cable_exposure": row.exposure_category,

            # Combined cable risk screening
            "cable_proximity_score": (
                cable_risk["cable_proximity_score"]
                if cable_risk else None
            ),

            "cable_risk_score": (
                cable_risk["cable_risk_score"]
                if cable_risk else None
            ),

            "cable_risk_category": (
                cable_risk["cable_risk_category"]
                if cable_risk else None
            ),

            "assessment_type": (
                cable_risk["assessment_type"]
                if cable_risk
                else "EARTHQUAKE_HAZARD_ONLY"
            ),

            # Official USGS ShakeMap measurements (None if no ShakeMap product)
            "pga": pga_val,
            "pgv": pgv_val,
            "mmi": mmi_val,
            "shakemap_available": sm_avail,
            "shakemap_version": sm_ver,
            "shakemap_timestamp": sm_time,
        })

    return {
        "total_assessed": len(assessments),
        "assessments": assessments,
        "shakemap_disclaimer": SHAKEMAP_DISCLAIMER,
    }


# --------------------------------------------------
# 7. ISOLATION FOREST SEISMIC-CABLE ANOMALY DETECTION
# --------------------------------------------------

class AnomalyEventResponse(BaseModel):
    usgs_id: str
    earthquake_location: str
    magnitude: Optional[float] = None
    depth: Optional[float] = None
    depth_km: Optional[float] = None
    cable_distance: Optional[float] = None
    distance_km: Optional[float] = None
    tsunami: bool = False
    tsunami_status: bool = False
    anomaly_score: float
    threat_level: str
    is_anomaly: bool
    cable_name: Optional[str] = None
    event_time: Optional[str] = None

    model_config = {"from_attributes": True}


@router.get(
    "/anomalies",
    response_model=List[AnomalyEventResponse],
    summary="Get Subsea Seismic Isolation Forest Anomalies",
    description="Retrieve multi-dimensional seismic-cable risk anomalies scored by the trained Isolation Forest model."
)
def get_earthquake_anomalies(
    limit: int = 100,
    db: Session = Depends(get_db)
):
    """
    Retrieve multi-dimensional seismic-cable risk anomalies using Isolation Forest.

    Evaluates historical and live seismic events against subsea cable proximity,
    flagging rare combinations of high magnitude, shallow/deep depth, close proximity,
    and tsunami triggers as multi-dimensional outliers.
    """
    if limit < 1 or limit > 1000:
        raise HTTPException(
            status_code=400,
            detail="Limit must be between 1 and 1000"
        )

    if not anomaly_detector.is_ready:
        raise HTTPException(
            status_code=503,
            detail="Anomaly detection service is currently unavailable. Model not loaded."
        )

    # Optimized CTE query joining indexed earthquake_events to earthquake_cable_risk_features view
    query = text("""
        WITH target_events AS (
            SELECT usgs_id FROM public.earthquake_events ORDER BY event_time DESC LIMIT :limit
        )
        SELECT
            f.usgs_id,
            f.magnitude,
            f.earthquake_location,
            f.depth_km,
            f.distance_km,
            f.tsunami,
            f.cable_name,
            f.event_time
        FROM target_events t
        JOIN public.earthquake_cable_risk_features f ON t.usgs_id = f.usgs_id
        ORDER BY f.event_time DESC
    """)

    try:
        result = db.execute(query, {"limit": limit}).mappings().fetchall()
    except Exception:
        db.rollback()
        # Fallback query directly on the view
        try:
            fallback_query = text("""
                SELECT
                    usgs_id,
                    magnitude,
                    earthquake_location,
                    depth_km,
                    distance_km,
                    tsunami,
                    cable_name,
                    event_time
                FROM public.earthquake_cable_risk_features
                LIMIT :limit
            """)
            result = db.execute(fallback_query, {"limit": limit}).mappings().fetchall()
        except Exception:
            db.rollback()
            raise HTTPException(
                status_code=500,
                detail="Database error while querying earthquake cable risk features."
            )

    if not result:
        return []

    # Vectorized batch prediction with resilient per-record fallback
    try:
        predictions = anomaly_detector.predict_batch([dict(row) for row in result])
    except Exception:
        predictions = []
        for row in result:
            try:
                p = anomaly_detector.predict(
                    magnitude=row["magnitude"],
                    depth_km=row["depth_km"],
                    distance_km=row["distance_km"],
                    tsunami=bool(row["tsunami"])
                )
            except Exception:
                p = {
                    "is_anomaly": False,
                    "anomaly_score": 0.0,
                    "threat_level": "NORMAL",
                    "raw_score": 0.0,
                    "model_version": "1.0.0"
                }
            predictions.append(p)

    anomalies = []
    for row, pred in zip(result, predictions):
        depth_val = float(row["depth_km"]) if row["depth_km"] is not None else 0.0
        dist_val = float(row["distance_km"]) if row["distance_km"] is not None else 0.0
        mag_val = float(row["magnitude"]) if row["magnitude"] is not None else 0.0
        tsunami_val = bool(row["tsunami"]) if row["tsunami"] is not None else False

        anomalies.append({
            "usgs_id": row["usgs_id"],
            "earthquake_location": row["earthquake_location"],
            "magnitude": mag_val,
            "depth": depth_val,
            "depth_km": depth_val,
            "cable_distance": dist_val,
            "distance_km": dist_val,
            "tsunami": tsunami_val,
            "tsunami_status": tsunami_val,
            "anomaly_score": pred["anomaly_score"],
            "threat_level": pred["threat_level"],
            "is_anomaly": pred["is_anomaly"],
            "cable_name": row["cable_name"],
            "event_time": (
                row["event_time"].isoformat()
                if row["event_time"] else None
            ),
        })

    return anomalies


# --------------------------------------------------
# 8. REAL-TIME USGS EARTHQUAKE INGESTION
# --------------------------------------------------

@router.post("/sync-live")
def sync_live_earthquakes(
    db: Session = Depends(get_db)
):
    """
    Fetch official real-time earthquake observations from USGS (all_hour feed)
    and store genuinely new events with PostGIS spatial geometry.
    """
    return sync_live_usgs_earthquakes(db)


# --------------------------------------------------
# 9. SHAKEMAP MEASUREMENTS & SYNC ENDPOINTS
# --------------------------------------------------

@router.get("/{usgs_id}/shakemap")
def get_shakemap_for_earthquake(
    usgs_id: str,
    force_sync: bool = False,
    db: Session = Depends(get_db)
):
    """
    Retrieve official USGS ShakeMap ground-motion products (PGA, PGV, MMI, version, timestamp).
    If not cached, attempts live retrieval from official USGS event service.
    Missing ShakeMap products are returned gracefully with null values and no fabricated data.
    """
    return get_or_sync_shakemap(db, usgs_id, force_sync=force_sync)


@router.post("/{usgs_id}/shakemap/sync")
def sync_shakemap_for_earthquake(
    usgs_id: str,
    db: Session = Depends(get_db)
):
    """
    Force fetch and store the latest official USGS ShakeMap product for an earthquake.
    """
    return get_or_sync_shakemap(db, usgs_id, force_sync=True)


@router.post("/shakemap/sync-batch")
def sync_batch_earthquake_shakemaps(
    limit: int = 15,
    db: Session = Depends(get_db)
):
    """
    Batch retrieve and store official USGS ShakeMaps for existing earthquake records.
    """
    if limit < 1 or limit > 100:
        raise HTTPException(status_code=400, detail="Limit must be between 1 and 100")
    return sync_batch_shakemaps(db, limit=limit)
