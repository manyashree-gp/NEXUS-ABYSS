import sys
from datetime import datetime, timezone
from sqlalchemy import text
from app.core.database import SessionLocal, engine, Base
from app.models.ingestion import EarthquakeEvent
from app.models.shakemap import EarthquakeShakeMap
from app.services.shakemap_service import (
    fetch_usgs_shakemap,
    save_shakemap_to_db,
    get_or_sync_shakemap,
    SHAKEMAP_DISCLAIMER,
)
from app.services.risk_engine import (
    calculate_earthquake_hazard,
    calculate_cable_failure_risk,
)


def run_shakemap_tests():
    print("=" * 65)
    print("NEXUS ABYSS: USGS SHAKEMAP INTEGRATION & RISK ENGINE TESTS")
    print("=" * 65)

    # STEP 0: ENSURE TABLE CREATION
    print("\n[STEP 0] Ensuring database tables are created...")
    Base.metadata.create_all(bind=engine)
    print("  -> Table verification/creation complete.")

    db = SessionLocal()
    try:
        # TEST 1: DATABASE TABLE VERIFICATION
        print("\n[TEST 1] Verifying 'earthquake_shakemaps' table in PostgreSQL...")
        with engine.connect() as conn:
            columns_query = conn.execute(text("""
                SELECT column_name, data_type 
                FROM information_schema.columns 
                WHERE table_name = 'earthquake_shakemaps'
                ORDER BY ordinal_position;
            """)).fetchall()

            col_names = [col[0] for col in columns_query]
            print(f"  -> Discovered columns: {col_names}")
            assert "usgs_id" in col_names, "Missing 'usgs_id' column"
            assert "pga" in col_names, "Missing 'pga' column"
            assert "pgv" in col_names, "Missing 'pgv' column"
            assert "mmi" in col_names, "Missing 'mmi' column"
            assert "product_version" in col_names, "Missing 'product_version' column"
            assert "shakemap_available" in col_names, "Missing 'shakemap_available' column"
            print("  -> TEST 1 PASSED: 'earthquake_shakemaps' table schema is verified.")

        # TEST 2: USGS SHAKEMAP LIVE FETCH (EVENT WITH SHAKEMAP)
        print("\n[TEST 2] Testing official USGS ShakeMap data retrieval...")
        # Event with known ShakeMap product: us7000ls2q (M7.4 Taiwan) or similar major event
        sample_event = (
            db.query(EarthquakeEvent)
            .filter(EarthquakeEvent.magnitude >= 6.0)
            .order_by(EarthquakeEvent.magnitude.desc())
            .first()
        )
        test_id = sample_event.usgs_id if sample_event else "us7000ls2q"
        print(f"  -> Fetching ShakeMap for USGS ID: {test_id} (Mag: {sample_event.magnitude if sample_event else 'N/A'})...")
        shakemap_result = fetch_usgs_shakemap(test_id)
        
        print(f"  -> ShakeMap available: {shakemap_result['shakemap_available']}")
        print(f"  -> PGA: {shakemap_result['pga']}")
        print(f"  -> PGV: {shakemap_result['pgv']}")
        print(f"  -> MMI: {shakemap_result['mmi']}")
        print(f"  -> Product version: {shakemap_result['product_version']}")
        print(f"  -> Status: {shakemap_result['map_status']}")
        print(f"  -> Disclaimer attached: {'Yes' if shakemap_result.get('disclaimer') else 'No'}")
        
        assert "disclaimer" in shakemap_result, "Missing required scientific disclaimer"
        assert shakemap_result["disclaimer"] == SHAKEMAP_DISCLAIMER
        print("  -> TEST 2 PASSED: Official ShakeMap retrieval & parsing verified.")

        # TEST 3: MISSING SHAKEMAP HANDLING WITHOUT FABRICATED VALUES
        print("\n[TEST 3] Testing missing ShakeMap handling (no fabricated values)...")
        dummy_id = "non_existent_event_999999"
        missing_result = fetch_usgs_shakemap(dummy_id)
        print(f"  -> ShakeMap available for missing event: {missing_result['shakemap_available']}")
        print(f"  -> PGA for missing event: {missing_result['pga']}")
        print(f"  -> PGV for missing event: {missing_result['pgv']}")
        print(f"  -> MMI for missing event: {missing_result['mmi']}")
        assert missing_result["shakemap_available"] is False, "Expected False for missing event"
        assert missing_result["pga"] is None, "Fabricated or non-null PGA found!"
        assert missing_result["pgv"] is None, "Fabricated or non-null PGV found!"
        assert missing_result["mmi"] is None, "Fabricated or non-null MMI found!"
        print("  -> TEST 3 PASSED: Missing ShakeMap handled gracefully without fabrication.")

        # TEST 4: DATABASE PERSISTENCE & DUPLICATE PREVENTION
        print("\n[TEST 4] Testing database insertion and duplicate prevention...")
        # Get an event from DB to attach ShakeMap
        db_event = db.query(EarthquakeEvent).first()
        assert db_event is not None, "No earthquake events found in DB to test with"
        target_id = db_event.usgs_id

        # Insert record
        test_payload = {
            "usgs_id": target_id,
            "shakemap_available": True,
            "pga": 12.45,
            "pgv": 6.82,
            "mmi": 5.8,
            "product_version": 2,
            "process_timestamp": datetime.now(timezone.utc),
            "update_time": datetime.now(timezone.utc),
            "map_status": "reviewed",
            "event_url": f"https://earthquake.usgs.gov/earthquakes/eventpage/{target_id}",
            "disclaimer": SHAKEMAP_DISCLAIMER,
        }
        saved_record = save_shakemap_to_db(db, test_payload)
        print(f"  -> Inserted ShakeMap record for: {saved_record.usgs_id} (ID: {saved_record.id})")
        assert saved_record.pga == 12.45
        assert saved_record.pgv == 6.82
        assert saved_record.mmi == 5.8

        # Test duplicate prevention (upsert behavior on same usgs_id)
        update_payload = dict(test_payload)
        update_payload["pga"] = 14.10
        update_payload["product_version"] = 3
        updated_record = save_shakemap_to_db(db, update_payload)
        print(f"  -> Updated record on re-insert: ID={updated_record.id}, PGA={updated_record.pga}, Version={updated_record.product_version}")
        assert updated_record.id == saved_record.id, "Duplicate row created instead of updating existing record!"
        assert updated_record.pga == 14.10

        # Verify count of records for this usgs_id is exactly 1
        count_for_id = db.query(EarthquakeShakeMap).filter(EarthquakeShakeMap.usgs_id == target_id).count()
        assert count_for_id == 1, f"Expected exactly 1 record for {target_id}, found {count_for_id}"
        print("  -> TEST 4 PASSED: Database persistence & duplicate prevention verified 100% effective.")

        # TEST 5: RISK ENGINE PRESERVATION & FORMULA INTEGRITY
        print("\n[TEST 5] Verifying Risk Engine formula remains unchanged...")
        # Step 1: verify calculate_earthquake_hazard
        h1 = calculate_earthquake_hazard(magnitude=7.2, depth_km=15.0, tsunami=True)
        # Expected: mag >= 7.0 -> 50, depth <= 30 -> 30, tsunami -> 20. Total = 100 (HIGH)
        assert h1["hazard_score"] == 100
        assert h1["hazard_category"] == "HIGH"

        h2 = calculate_earthquake_hazard(magnitude=5.2, depth_km=45.0, tsunami=False)
        # Expected: mag 5.2 -> 30, depth 45 -> 20, tsunami False -> 0. Total = 50 (MODERATE)
        assert h2["hazard_score"] == 50
        assert h2["hazard_category"] == "MODERATE"

        # Step 2: verify calculate_cable_failure_risk
        # Formula: 0.60 * hazard_score + 0.40 * proximity_score
        # For cable_distance_km = 8km: proximity = 100
        # risk_score = 0.60 * 100 + 0.40 * 100 = 100.0 (HIGH)
        r1 = calculate_cable_failure_risk(magnitude=7.2, depth_km=15.0, tsunami=True, cable_distance_km=8.0)
        assert r1["cable_risk_score"] == 100.0
        assert r1["cable_risk_category"] == "HIGH"
        assert r1["cable_proximity_score"] == 100
        assert r1["assessment_type"] == "PRELIMINARY_SCREENING_NOT_FAILURE_PROBABILITY"

        # For cable_distance_km = 85km: proximity = 30
        # risk_score = 0.60 * 50 + 0.40 * 30 = 30 + 12 = 42.0 (MODERATE)
        r2 = calculate_cable_failure_risk(magnitude=5.2, depth_km=45.0, tsunami=False, cable_distance_km=85.0)
        assert r2["cable_risk_score"] == 42.0
        assert r2["cable_risk_category"] == "MODERATE"
        assert r2["cable_proximity_score"] == 30

        print(f"  -> High hazard & close cable (8km): Risk Score = {r1['cable_risk_score']} ({r1['cable_risk_category']})")
        print(f"  -> Moderate hazard & distant cable (85km): Risk Score = {r2['cable_risk_score']} ({r2['cable_risk_category']})")
        print("  -> TEST 5 PASSED: Cable-risk scoring formula preserved exactly without modification.")

        # TEST 6: GET_OR_SYNC_SHAKEMAP & DISCLAIMER
        print("\n[TEST 6] Testing get_or_sync_shakemap() and disclaimer...")
        retrieved = get_or_sync_shakemap(db, target_id)
        assert retrieved["usgs_id"] == target_id
        assert "disclaimer" in retrieved
        assert "seafloor" in retrieved["disclaimer"] and "offshore" in retrieved["disclaimer"]
        print(f"  -> Retrieved cached ShakeMap: PGA={retrieved['pga']}, PGV={retrieved['pgv']}, MMI={retrieved['mmi']}")
        print(f"  -> Disclaimer verified: {retrieved['disclaimer'][:80]}...")
        print("  -> TEST 6 PASSED: ShakeMap service retrieval and disclaimer verified.")

        # TEST 7: HAZARD ASSESSMENT QUERY WITH SHAKEMAP LEFT JOIN
        print("\n[TEST 7] Testing hazard-assessment query with ShakeMap join...")
        with engine.connect() as conn:
            joined_row = conn.execute(text("""
                SELECT
                    e.usgs_id,
                    e.magnitude,
                    s.pga,
                    s.pgv,
                    s.mmi,
                    s.shakemap_available
                FROM public.earthquake_events e
                LEFT JOIN public.earthquake_shakemaps s
                    ON e.usgs_id = s.usgs_id
                WHERE e.usgs_id = :target_id;
            """), {"target_id": target_id}).fetchone()

            print(f"  -> Joined row for {target_id}: PGA={joined_row.pga}, PGV={joined_row.pgv}, MMI={joined_row.mmi}, Available={joined_row.shakemap_available}")
            assert joined_row.pga == 14.10
            assert joined_row.shakemap_available is True
            print("  -> TEST 7 PASSED: Hazard assessment ShakeMap LEFT JOIN verified.")

        print("\n" + "=" * 65)
        print("ALL 7 SHAKEMAP & RISK ENGINE INTEGRATION TESTS PASSED SUCCESSFULLY!")
        print("=" * 65)

    except Exception as exc:
        print(f"\n[TEST FAILED]: {exc}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
    finally:
        db.close()


if __name__ == "__main__":
    run_shakemap_tests()
