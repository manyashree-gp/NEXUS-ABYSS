import sys
from datetime import datetime
from app.core.database import SessionLocal, engine
from app.models.ingestion import EarthquakeEvent
from app.ingestion.connectors.usgs import fetch_live_earthquakes
from app.services.live_ingestion import sync_live_usgs_earthquakes
from app.services.risk_engine import calculate_cable_failure_risk
from sqlalchemy import text


def run_tests():
    print("=" * 60)
    print("NEXUS ABYSS: REAL-TIME USGS INGESTION & INTEGRATION TESTS")
    print("=" * 60)

    db = SessionLocal()
    try:
        # TEST 1: USGS LIVE FEED CONNECTOR
        print("\n[TEST 1] Testing fetch_live_earthquakes() from official USGS feed...")
        live_events = fetch_live_earthquakes()
        print(f"  -> Fetched {len(live_events)} events from past hour USGS feed.")
        if len(live_events) > 0:
            sample = live_events[0]
            print(f"  -> Sample Event: USGS ID={sample['usgs_id']}, Mag={sample['magnitude']}, Place={sample['place']}")
            assert "usgs_id" in sample, "Missing usgs_id in live feed event"
            assert "latitude" in sample and "longitude" in sample, "Missing lat/lon coordinates"
            print("  -> TEST 1 PASSED: Live feed parsed successfully.")
        else:
            print("  -> Notice: USGS reported 0 events in the past hour (valid feed response).")

        # TEST 2: DATABASE INITIAL STATE
        initial_count = db.query(EarthquakeEvent).count()
        print(f"\n[TEST 2] Verifying initial database count...")
        print(f"  -> Current stored earthquake events: {initial_count}")
        assert initial_count >= 100, f"Expected at least 100 historical events, found {initial_count}"
        print("  -> TEST 2 PASSED: Historical database records intact.")

        # TEST 3: LIVE SYNC & POSTGIS INGESTION
        print("\n[TEST 3] Running sync_live_usgs_earthquakes(db)...")
        sync_result = sync_live_usgs_earthquakes(db)
        print(f"  -> Status: {sync_result['status']}")
        print(f"  -> Records fetched: {sync_result['records_fetched']}")
        print(f"  -> New records saved: {sync_result['records_saved']}")
        print(f"  -> Total stored in DB: {sync_result['total_earthquakes']}")
        assert sync_result["total_earthquakes"] >= initial_count, "Database event count decreased unexpectedly"
        print("  -> TEST 3 PASSED: Sync executed cleanly.")

        # TEST 4: DE-DUPLICATION TEST (Run sync again immediately)
        print("\n[TEST 4] Testing duplicate prevention with second sync...")
        repeat_sync = sync_live_usgs_earthquakes(db)
        print(f"  -> Records fetched: {repeat_sync['records_fetched']}")
        print(f"  -> New records saved on repeat: {repeat_sync['records_saved']}")
        assert repeat_sync["records_saved"] == 0, f"Expected 0 new records on immediate re-sync, got {repeat_sync['records_saved']}"
        assert repeat_sync["total_earthquakes"] == sync_result["total_earthquakes"], "Duplicate record was added!"
        print("  -> TEST 4 PASSED: Duplicate prevention (ON CONFLICT DO NOTHING) verified 100% effective.")

        # TEST 5: POSTGIS GEOMETRY & LATERAL VIEW CALCULATION
        print("\n[TEST 5] Verifying PostGIS geometry and nearest cable calculation...")
        with engine.connect() as conn:
            # Check geometry on latest event
            latest = conn.execute(text("""
                SELECT usgs_id, magnitude, place, ST_AsText(geom) as geom_wkt
                FROM public.earthquake_events
                ORDER BY event_time DESC
                LIMIT 1;
            """)).fetchone()

            print(f"  -> Latest event in DB: {latest.usgs_id} ({latest.place})")
            print(f"  -> PostGIS Point Geometry: {latest.geom_wkt}")
            assert latest.geom_wkt is not None and "POINT" in latest.geom_wkt, "PostGIS geometry is NULL or invalid!"

            # Check earthquake_cable_exposure lateral join view
            view_row = conn.execute(text("""
                SELECT usgs_id, magnitude, cable_name, distance_km, exposure_category
                FROM public.earthquake_cable_exposure
                WHERE usgs_id = :usgs_id;
            """), {"usgs_id": latest.usgs_id}).fetchone()

            print(f"  -> Nearest Submarine Cable: {view_row.cable_name}")
            print(f"  -> Cable Distance: {view_row.distance_km:.2f} km")
            print(f"  -> Exposure Category: {view_row.exposure_category}")
            assert view_row.cable_name is not None, "Cable name is None in PostGIS view"
            assert view_row.distance_km >= 0, "Negative cable distance"
            print("  -> TEST 5 PASSED: PostGIS spatial cable distance computed automatically.")

        # TEST 6: RISK ENGINE EVALUATION
        print("\n[TEST 6] Testing Risk Engine on latest event...")
        risk = calculate_cable_failure_risk(
            magnitude=latest.magnitude or 4.0,
            depth_km=10.0,
            tsunami=False,
            cable_distance_km=view_row.distance_km
        )
        print(f"  -> Calculated Cable Risk Score: {risk['cable_risk_score']} / 100")
        print(f"  -> Risk Category: {risk['cable_risk_category']}")
        assert risk["cable_risk_score"] >= 0 and risk["cable_risk_score"] <= 100
        print("  -> TEST 6 PASSED: Cable risk screening score calculated.")

        print("\n" + "=" * 60)
        print("ALL 6 BACKEND & POSTGIS INTEGRATION TESTS PASSED SUCCESSFULLY!")
        print("=" * 60)

    except Exception as exc:
        print(f"\n[TEST FAILED]: {exc}")
        sys.exit(1)
    finally:
        db.close()


if __name__ == "__main__":
    run_tests()
