import logging
import time
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.ingestion import EarthquakeEvent, IngestionRun, DataSource
from app.ingestion.connectors.usgs import fetch_historical_earthquakes_chunk

logger = logging.getLogger(__name__)


def generate_time_windows(
    start_date: datetime,
    end_date: datetime,
    slice_days: int = 30
) -> List[tuple[datetime, datetime]]:
    """
    Split a date range into chronological consecutive time windows.
    """
    windows = []
    current_start = start_date
    delta = timedelta(days=slice_days)

    while current_start < end_date:
        current_end = min(current_start + delta, end_date)
        windows.append((current_start, current_end))
        current_start = current_end

    return windows


def execute_batch_upsert(
    db: Session,
    events_batch: List[Dict[str, Any]]
) -> tuple[int, int, int]:
    """
    Execute atomic multi-row UPSERT for a batch of events (e.g. up to 200 events).
    Returns (inserted_count, updated_count, skipped_count).
    """
    if not events_batch:
        return 0, 0, 0

    values_clauses = []
    params = {}

    for i, event in enumerate(events_batch):
        raw_time = event.get("time")
        if raw_time is not None:
            event_time = datetime.fromtimestamp(raw_time / 1000.0, tz=timezone.utc)
        else:
            event_time = datetime.now(timezone.utc)

        p_uid = f"uid_{i}"
        p_mag = f"mag_{i}"
        p_plc = f"plc_{i}"
        p_lat = f"lat_{i}"
        p_lon = f"lon_{i}"
        p_dep = f"dep_{i}"
        p_tim = f"tim_{i}"
        p_tsu = f"tsu_{i}"
        p_url = f"url_{i}"

        params[p_uid] = event["usgs_id"]
        params[p_mag] = event.get("magnitude")
        params[p_plc] = event.get("place")
        params[p_lat] = event["latitude"]
        params[p_lon] = event["longitude"]
        params[p_dep] = event.get("depth_km")
        params[p_tim] = event_time
        params[p_tsu] = bool(event.get("tsunami", False))
        params[p_url] = event.get("event_url")

        values_clauses.append(
            f"( "
            f":{p_uid}, :{p_mag}, :{p_plc}, :{p_lat}, :{p_lon}, :{p_dep}, "
            f":{p_tim}, :{p_tsu}, :{p_url}, NOW(), "
            f"ST_SetSRID(ST_MakePoint(:{p_lon}, :{p_lat}), 4326) "
            f")"
        )

    all_values_sql = ",\n    ".join(values_clauses)

    query_str = f"""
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
        VALUES
        {all_values_sql}
        ON CONFLICT (usgs_id) DO UPDATE SET
            magnitude   = EXCLUDED.magnitude,
            place       = EXCLUDED.place,
            latitude    = EXCLUDED.latitude,
            longitude   = EXCLUDED.longitude,
            depth_km    = EXCLUDED.depth_km,
            event_time  = EXCLUDED.event_time,
            tsunami     = EXCLUDED.tsunami,
            event_url   = EXCLUDED.event_url,
            fetched_at  = NOW(),
            geom        = ST_SetSRID(ST_MakePoint(EXCLUDED.longitude, EXCLUDED.latitude), 4326)
        WHERE
            earthquake_events.magnitude   IS DISTINCT FROM EXCLUDED.magnitude
            OR earthquake_events.place       IS DISTINCT FROM EXCLUDED.place
            OR earthquake_events.latitude    IS DISTINCT FROM EXCLUDED.latitude
            OR earthquake_events.longitude   IS DISTINCT FROM EXCLUDED.longitude
            OR earthquake_events.depth_km    IS DISTINCT FROM EXCLUDED.depth_km
            OR earthquake_events.event_time  IS DISTINCT FROM EXCLUDED.event_time
            OR earthquake_events.tsunami     IS DISTINCT FROM EXCLUDED.tsunami
            OR earthquake_events.event_url   IS DISTINCT FROM EXCLUDED.event_url
        RETURNING (xmax = 0) AS is_insert;
    """

    results = db.execute(text(query_str), params).fetchall()

    inserted = sum(1 for r in results if r[0] is True)
    updated = sum(1 for r in results if r[0] is False)
    skipped = len(events_batch) - len(results)

    return inserted, updated, skipped


def run_historical_earthquake_ingestion(
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None,
    min_magnitude: float = 4.0,
    slice_days: int = 30,
    batch_size: int = 200,
    throttle_seconds: float = 0.5,
    progress_callback: Optional[callable] = None
) -> Dict[str, Any]:
    """
    Execute 12-month historical USGS earthquake ingestion with atomic upsert,
    geom recalculation, and audit tracking in ingestion_runs.
    """
    if end_date is None:
        end_date = datetime(2026, 11, 16, 23, 59, 59, tzinfo=timezone.utc)
    if start_date is None:
        start_date = datetime(2025, 11, 16, 0, 0, 0, tzinfo=timezone.utc)

    db: Session = SessionLocal()

    # 1. Audit initialization
    initial_count = db.query(EarthquakeEvent).count()

    usgs_source = db.query(DataSource).filter_by(slug="usgs-earthquake").first()
    source_id = usgs_source.id if usgs_source else 4

    audit_run = IngestionRun(
        source_id=source_id,
        status="running",
        records_fetched=0,
        records_saved=0,
        metadata_json={
            "description": "12-month historical USGS earthquake ingestion",
            "min_magnitude": min_magnitude,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "initial_db_count": initial_count,
        }
    )
    db.add(audit_run)
    db.commit()
    db.refresh(audit_run)
    run_id = audit_run.id

    windows = generate_time_windows(start_date, end_date, slice_days=slice_days)
    total_windows = len(windows)

    total_fetched = 0
    total_inserted = 0
    total_updated = 0
    total_skipped = 0

    chunk_summaries = []

    try:
        for idx, (w_start, w_end) in enumerate(windows, 1):
            w_start_str = w_start.strftime("%Y-%m-%dT%H:%M:%S")
            w_end_str = w_end.strftime("%Y-%m-%dT%H:%M:%S")

            # Fetch observations from USGS
            events = fetch_historical_earthquakes_chunk(
                start_time=w_start_str,
                end_time=w_end_str,
                min_magnitude=min_magnitude
            )

            chunk_fetched = len(events)
            chunk_inserted = 0
            chunk_updated = 0
            chunk_skipped = 0

            # Execute batch upserts inside chunk transaction
            for b_idx in range(0, chunk_fetched, batch_size):
                sub_batch = events[b_idx : b_idx + batch_size]
                b_ins, b_upd, b_skp = execute_batch_upsert(db, sub_batch)
                chunk_inserted += b_ins
                chunk_updated += b_upd
                chunk_skipped += b_skp

            # Commit the chunk transaction
            db.commit()

            total_fetched += chunk_fetched
            total_inserted += chunk_inserted
            total_updated += chunk_updated
            total_skipped += chunk_skipped

            chunk_info = {
                "chunk_index": idx,
                "total_chunks": total_windows,
                "window_start": w_start_str,
                "window_end": w_end_str,
                "fetched": chunk_fetched,
                "inserted": chunk_inserted,
                "updated": chunk_updated,
                "skipped": chunk_skipped,
            }
            chunk_summaries.append(chunk_info)

            if progress_callback:
                progress_callback(chunk_info)

            # Polite throttle between requests
            if idx < total_windows and throttle_seconds > 0:
                time.sleep(throttle_seconds)

        # 2. Finalize audit
        final_count = db.query(EarthquakeEvent).count()

        audit_run.status = "completed"
        audit_run.completed_at = datetime.now(timezone.utc)
        audit_run.records_fetched = total_fetched
        audit_run.records_saved = total_inserted
        audit_run.metadata_json = {
            "description": "12-month historical USGS earthquake ingestion",
            "min_magnitude": min_magnitude,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "initial_db_count": initial_count,
            "final_db_count": final_count,
            "total_fetched": total_fetched,
            "total_inserted": total_inserted,
            "total_updated": total_updated,
            "total_skipped": total_skipped,
            "chunks_processed": total_windows,
            "chunk_summaries": chunk_summaries,
        }
        db.commit()

        return {
            "status": "success",
            "run_id": run_id,
            "initial_count": initial_count,
            "final_count": final_count,
            "total_fetched": total_fetched,
            "total_inserted": total_inserted,
            "total_updated": total_updated,
            "total_skipped": total_skipped,
            "chunks_processed": total_windows,
            "chunk_summaries": chunk_summaries,
        }

    except Exception as exc:
        db.rollback()
        logger.error(f"Historical ingestion failed: {exc}", exc_info=True)
        try:
            audit_run.status = "failed"
            audit_run.completed_at = datetime.now(timezone.utc)
            audit_run.error_message = str(exc)
            db.commit()
        except Exception:
            pass
        raise
    finally:
        db.close()
