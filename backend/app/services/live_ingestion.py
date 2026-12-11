import logging
from datetime import datetime, timezone
from typing import Dict, Any, List
from sqlalchemy.orm import Session
from sqlalchemy import text

from app.ingestion.connectors.usgs import fetch_live_earthquakes
from app.models.ingestion import EarthquakeEvent

logger = logging.getLogger(__name__)


def sync_live_usgs_earthquakes(db: Session) -> Dict[str, Any]:
    """
    Ingest real-time earthquake observations from USGS (past hour feed).

    Safety & Integrity Guarantees:
    - Checks incoming usgs_id against existing records.
    - Uses PostgreSQL ON CONFLICT (usgs_id) DO NOTHING.
    - Never overwrites or deletes existing historical records.
    - Sets PostGIS point geometry: ST_SetSRID(ST_MakePoint(lon, lat), 4326).
    - Enables instantaneous nearest-cable calculation via earthquake_cable_exposure.
    """
    live_events: List[Dict[str, Any]] = fetch_live_earthquakes()

    if not live_events:
        return {
            "status": "success",
            "records_fetched": 0,
            "records_saved": 0,
            "new_events": [],
            "message": "No real-time events returned or USGS feed temporarily unreachable",
            "total_earthquakes": db.query(EarthquakeEvent).count(),
        }

    incoming_ids = [e["usgs_id"] for e in live_events if e.get("usgs_id")]

    # Query already stored usgs_ids to filter down to genuinely new events
    existing_rows = (
        db.query(EarthquakeEvent.usgs_id)
        .filter(EarthquakeEvent.usgs_id.in_(incoming_ids))
        .all()
    )
    existing_id_set = {r[0] for r in existing_rows}

    new_events = [e for e in live_events if e["usgs_id"] not in existing_id_set]

    saved_count = 0
    saved_ids: List[str] = []

    insert_sql = text("""
        INSERT INTO public.earthquake_events (
            usgs_id,
            magnitude,
            place,
            latitude,
            longitude,
            depth_km,
            event_time,
            tsunami,
            event_url,
            fetched_at,
            geom
        )
        VALUES (
            :usgs_id,
            :magnitude,
            :place,
            :latitude,
            :longitude,
            :depth_km,
            :event_time,
            :tsunami,
            :event_url,
            NOW(),
            ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)
        )
        ON CONFLICT (usgs_id) DO NOTHING;
    """)

    for event in new_events:
        try:
            # Convert millisecond epoch to UTC datetime
            raw_time = event.get("time")
            if raw_time is not None:
                event_time = datetime.fromtimestamp(raw_time / 1000.0, tz=timezone.utc)
            else:
                event_time = datetime.now(timezone.utc)

            params = {
                "usgs_id": event["usgs_id"],
                "magnitude": event.get("magnitude"),
                "place": event.get("place"),
                "latitude": event["latitude"],
                "longitude": event["longitude"],
                "depth_km": event.get("depth_km"),
                "event_time": event_time,
                "tsunami": bool(event.get("tsunami", False)),
                "event_url": event.get("event_url"),
            }

            result = db.execute(insert_sql, params)
            if result.rowcount > 0:
                saved_count += 1
                saved_ids.append(event["usgs_id"])

        except Exception as err:
            logger.error(f"Error saving earthquake {event.get('usgs_id')}: {err}")
            continue

    if saved_count > 0:
        db.commit()
    else:
        db.rollback()

    total_count = db.query(EarthquakeEvent).count()

    return {
        "status": "success",
        "records_fetched": len(live_events),
        "records_saved": saved_count,
        "new_events": saved_ids,
        "total_earthquakes": total_count,
        "message": f"Ingestion complete: {saved_count} new events added, {len(live_events) - saved_count} existing ignored",
    }
