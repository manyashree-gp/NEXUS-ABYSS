import sys
import os
from datetime import datetime, timezone

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.services.historical_ingestion import run_historical_earthquake_ingestion
from app.core.database import SessionLocal
from app.models.shakemap import EarthquakeShakeMap


def print_progress(chunk_info: dict):
    idx = chunk_info["chunk_index"]
    total = chunk_info["total_chunks"]
    start = chunk_info["window_start"][:10]
    end = chunk_info["window_end"][:10]
    fetched = chunk_info["fetched"]
    ins = chunk_info["inserted"]
    upd = chunk_info["updated"]
    skp = chunk_info["skipped"]
    print(f"[{idx:02d}/{total:02d}] {start} -> {end} | Fetched: {fetched:5d} | Ins: {ins:5d} | Upd: {upd:3d} | Skip: {skp:3d}")


def main():
    print("=" * 75)
    print("NEXUS ABYSS: 12-MONTH HISTORICAL USGS EARTHQUAKE INGESTION PIPELINE")
    print("=" * 75)

    # 1. Pre-ingestion ShakeMap count check
    db = SessionLocal()
    initial_shakemaps = db.query(EarthquakeShakeMap).count()
    db.close()
    print(f"Pre-ingestion ShakeMap records in database: {initial_shakemaps} (Preservation Check)")

    start_date = datetime(2025, 11, 16, 0, 0, 0, tzinfo=timezone.utc)
    end_date = datetime(2026, 11, 16, 23, 59, 59, tzinfo=timezone.utc)

    print(f"Target Time Window : {start_date.strftime('%Y-%m-%d')} to {end_date.strftime('%Y-%m-%d')}")
    print(f"Magnitude Cutoff   : M >= 4.0")
    print(f"Chunk Window Size  : 30 days")
    print(f"Inter-chunk Delay  : 0.5s")
    print("-" * 75)
    print("Beginning chunked ingestion from USGS ComCat API...")
    print("-" * 75)

    t0 = datetime.now()
    summary = run_historical_earthquake_ingestion(
        start_date=start_date,
        end_date=end_date,
        min_magnitude=4.0,
        slice_days=30,
        throttle_seconds=0.5,
        progress_callback=print_progress
    )
    t1 = datetime.now()
    elapsed = (t1 - t0).total_seconds()

    # 2. Post-ingestion ShakeMap count check
    db = SessionLocal()
    final_shakemaps = db.query(EarthquakeShakeMap).count()
    db.close()

    print("\n" + "=" * 75)
    print("INGESTION PIPELINE EXECUTION COMPLETED SUCCESSFULLY")
    print("=" * 75)
    print(f"Ingestion Run Audit ID : {summary['run_id']}")
    print(f"Elapsed Time           : {elapsed:.1f} seconds")
    print("-" * 75)
    print(f"{'Metric':<30} | {'Value':>15}")
    print("-" * 75)
    print(f"{'Initial Database Records':<30} | {summary['initial_count']:>15,d}")
    print(f"{'Total Records Fetched':<30} | {summary['total_fetched']:>15,d}")
    print(f"{'Newly Inserted Records':<30} | {summary['total_inserted']:>15,d}")
    print(f"{'Updated Records':<30} | {summary['total_updated']:>15,d}")
    print(f"{'Skipped (Identical Duplicates)':<30} | {summary['total_skipped']:>15,d}")
    print(f"{'Final Database Records':<30} | {summary['final_count']:>15,d}")
    print("-" * 75)
    print(f"{'Pre-Ingestion ShakeMaps':<30} | {initial_shakemaps:>15,d}")
    print(f"{'Post-Ingestion ShakeMaps':<30} | {final_shakemaps:>15,d}")
    print(f"{'ShakeMaps Intact / Preserved':<30} | {'YES (100%)' if initial_shakemaps == final_shakemaps else 'NO':>15}")
    print("=" * 75)


if __name__ == "__main__":
    main()
