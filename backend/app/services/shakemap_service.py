import logging
from datetime import datetime, timezone
from typing import Dict, Any, Optional, List
import httpx
from sqlalchemy.orm import Session
from sqlalchemy import text
from tenacity import retry, stop_after_attempt, wait_exponential

from app.models.shakemap import EarthquakeShakeMap
from app.models.ingestion import EarthquakeEvent

logger = logging.getLogger(__name__)

# Standard USGS scientific disclaimer for offshore cable risk context
SHAKEMAP_DISCLAIMER = (
    "USGS ShakeMap ground-motion values (PGA, PGV, MMI) are modeled primarily from "
    "onshore seismic stations and empirical attenuation equations. They may not represent "
    "actual offshore seafloor ground motion or subsea geotechnical conditions affecting "
    "submarine cables."
)

USGS_EVENT_DETAIL_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
USGS_FEED_DETAIL_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail"


def _safe_float(val: Any) -> Optional[float]:
    """Safely parse a float without fabricating or guessing default values."""
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _safe_int(val: Any) -> Optional[int]:
    """Safely parse an integer product version."""
    if val is None or val == "":
        return None
    try:
        return int(val)
    except (ValueError, TypeError):
        return None


def _parse_timestamp(val: Any) -> Optional[datetime]:
    """Parse millisecond epoch or ISO timestamp string into UTC datetime."""
    if not val:
        return None
    try:
        if isinstance(val, (int, float)):
            return datetime.fromtimestamp(val / 1000.0, tz=timezone.utc)
        if isinstance(val, str):
            if val.isdigit():
                return datetime.fromtimestamp(int(val) / 1000.0, tz=timezone.utc)
            # Try ISO format
            clean_str = val.replace("Z", "+00:00")
            return datetime.fromisoformat(clean_str)
    except Exception as exc:
        logger.warning(f"Failed to parse timestamp '{val}': {exc}")
    return None


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=6),
    reraise=False,
)
def fetch_usgs_shakemap(usgs_id: str) -> Dict[str, Any]:
    """
    Retrieve official USGS ShakeMap product for a given event ID.

    Requirements adherence:
    - Retrieves official PGA, PGV, MMI, product version and timestamps.
    - Handles missing ShakeMap products gracefully without generating estimated or fabricated values.
    - Attaches clear scientific disclaimer regarding offshore ground-motion limitations.
    """
    default_empty = {
        "usgs_id": usgs_id,
        "shakemap_available": False,
        "pga": None,
        "pgv": None,
        "mmi": None,
        "product_version": None,
        "process_timestamp": None,
        "update_time": None,
        "map_status": "not_available",
        "event_url": f"https://earthquake.usgs.gov/earthquakes/eventpage/{usgs_id}/shakemap/pga",
        "disclaimer": SHAKEMAP_DISCLAIMER,
    }

    try:
        # Try USGS FDSNWS detail query first
        url = f"{USGS_EVENT_DETAIL_URL}?eventid={usgs_id}&format=geojson"
        with httpx.Client(timeout=12.0) as client:
            resp = client.get(url)
            if resp.status_code == 404:
                # Fallback to feed detail URL
                url_fallback = f"{USGS_FEED_DETAIL_URL}/{usgs_id}.geojson"
                resp = client.get(url_fallback)

            if resp.status_code != 200:
                logger.info(f"No detail found on USGS for {usgs_id} (HTTP {resp.status_code})")
                return default_empty

            data = resp.json()

        properties = data.get("properties", {})
        products = properties.get("products", {})
        shakemaps = products.get("shakemap", [])

        if not shakemaps:
            # Event exists on USGS but has no official ShakeMap product generated
            logger.info(f"Earthquake {usgs_id} has no official ShakeMap product on USGS")
            return default_empty

        # Preferred ShakeMap product is typically the primary reviewed entry
        sm = shakemaps[0]
        sm_props = sm.get("properties", {})

        pga = _safe_float(sm_props.get("pga"))
        pgv = _safe_float(sm_props.get("pgv"))
        mmi = _safe_float(sm_props.get("mmi")) or _safe_float(properties.get("mmi"))
        version = _safe_int(sm_props.get("version"))
        process_time = _parse_timestamp(sm_props.get("process-timestamp"))
        update_time = _parse_timestamp(sm.get("updateTime"))
        map_status = sm.get("status") or sm_props.get("review-status") or "available"

        return {
            "usgs_id": usgs_id,
            "shakemap_available": True,
            "pga": pga,
            "pgv": pgv,
            "mmi": mmi,
            "product_version": version,
            "process_timestamp": process_time,
            "update_time": update_time,
            "map_status": map_status,
            "event_url": sm.get("url") or f"https://earthquake.usgs.gov/earthquakes/eventpage/{usgs_id}/shakemap/pga",
            "disclaimer": SHAKEMAP_DISCLAIMER,
        }

    except Exception as exc:
        logger.warning(f"Error fetching ShakeMap for {usgs_id}: {exc}")
        return default_empty


def save_shakemap_to_db(db: Session, data: Dict[str, Any]) -> Optional[EarthquakeShakeMap]:
    """
    Store or update official ShakeMap measurements in the PostgreSQL database.
    Requires parent event in earthquake_events to satisfy foreign key constraint.
    """
    usgs_id = data["usgs_id"]

    # Verify parent event exists before inserting to respect foreign key constraint
    parent_exists = (
        db.query(EarthquakeEvent.usgs_id)
        .filter(EarthquakeEvent.usgs_id == usgs_id)
        .first()
    )
    if not parent_exists:
        logger.info(f"Parent event {usgs_id} not present in earthquake_events table; skipping DB persistence")
        return None

    existing = (
        db.query(EarthquakeShakeMap)
        .filter(EarthquakeShakeMap.usgs_id == usgs_id)
        .first()
    )

    if existing:
        existing.shakemap_available = data.get("shakemap_available", False)
        existing.pga = data.get("pga")
        existing.pgv = data.get("pgv")
        existing.mmi = data.get("mmi")
        existing.product_version = data.get("product_version")
        existing.process_timestamp = data.get("process_timestamp")
        existing.update_time = data.get("update_time")
        existing.map_status = data.get("map_status")
        existing.event_url = data.get("event_url")
        existing.fetched_at = datetime.now(timezone.utc)
        record = existing
    else:
        record = EarthquakeShakeMap(
            usgs_id=usgs_id,
            shakemap_available=data.get("shakemap_available", False),
            pga=data.get("pga"),
            pgv=data.get("pgv"),
            mmi=data.get("mmi"),
            product_version=data.get("product_version"),
            process_timestamp=data.get("process_timestamp"),
            update_time=data.get("update_time"),
            map_status=data.get("map_status"),
            event_url=data.get("event_url"),
        )
        db.add(record)

    try:
        db.commit()
        db.refresh(record)
    except Exception as err:
        db.rollback()
        logger.error(f"Error saving ShakeMap for {usgs_id}: {err}")
        raise

    return record


def get_or_sync_shakemap(
    db: Session,
    usgs_id: str,
    force_sync: bool = False
) -> Dict[str, Any]:
    """
    Retrieve stored ShakeMap or fetch live from USGS if not cached.
    """
    if not force_sync:
        cached = (
            db.query(EarthquakeShakeMap)
            .filter(EarthquakeShakeMap.usgs_id == usgs_id)
            .first()
        )
        if cached:
            return {
                "usgs_id": cached.usgs_id,
                "shakemap_available": cached.shakemap_available,
                "pga": cached.pga,
                "pgv": cached.pgv,
                "mmi": cached.mmi,
                "product_version": cached.product_version,
                "process_timestamp": (
                    cached.process_timestamp.isoformat()
                    if cached.process_timestamp else None
                ),
                "update_time": (
                    cached.update_time.isoformat()
                    if cached.update_time else None
                ),
                "map_status": cached.map_status,
                "event_url": cached.event_url,
                "disclaimer": SHAKEMAP_DISCLAIMER,
            }

    # Fetch fresh from USGS
    fresh_data = fetch_usgs_shakemap(usgs_id)
    saved = save_shakemap_to_db(db, fresh_data)
    if not saved:
        return fresh_data

    return {
        "usgs_id": saved.usgs_id,
        "shakemap_available": saved.shakemap_available,
        "pga": saved.pga,
        "pgv": saved.pgv,
        "mmi": saved.mmi,
        "product_version": saved.product_version,
        "process_timestamp": (
            saved.process_timestamp.isoformat()
            if saved.process_timestamp else None
        ),
        "update_time": (
            saved.update_time.isoformat()
            if saved.update_time else None
        ),
        "map_status": saved.map_status,
        "event_url": saved.event_url,
        "disclaimer": SHAKEMAP_DISCLAIMER,
    }


def sync_batch_shakemaps(db: Session, limit: int = 15) -> Dict[str, Any]:
    """
    Batch retrieve and store official USGS ShakeMaps for existing earthquake events.
    Prioritizes events without a ShakeMap record or higher magnitude events.
    """
    # Select events that do not have a shakemap record yet
    events_to_sync = (
        db.query(EarthquakeEvent.usgs_id)
        .outerjoin(EarthquakeShakeMap, EarthquakeEvent.usgs_id == EarthquakeShakeMap.usgs_id)
        .filter(EarthquakeShakeMap.id.is_(None))
        .order_by(EarthquakeEvent.magnitude.desc().nullslast(), EarthquakeEvent.event_time.desc())
        .limit(limit)
        .all()
    )

    synced_count = 0
    available_count = 0
    results: List[Dict[str, Any]] = []

    for row in events_to_sync:
        usgs_id = row[0]
        data = fetch_usgs_shakemap(usgs_id)
        save_shakemap_to_db(db, data)
        synced_count += 1
        if data.get("shakemap_available"):
            available_count += 1
        results.append({
            "usgs_id": usgs_id,
            "shakemap_available": data.get("shakemap_available", False),
            "pga": data.get("pga"),
            "pgv": data.get("pgv"),
            "mmi": data.get("mmi"),
        })

    return {
        "status": "success",
        "processed": synced_count,
        "available_shakemaps": available_count,
        "records": results,
        "disclaimer": SHAKEMAP_DISCLAIMER,
    }
