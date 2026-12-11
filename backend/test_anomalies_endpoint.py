import sys
import json
import time
from fastapi.testclient import TestClient

print("[*] Importing app...", flush=True)
from app.main import app
print("[*] Creating TestClient...", flush=True)
client = TestClient(app)
print("[*] TestClient created.", flush=True)

def test_anomaly_endpoint():
    print("=" * 70, flush=True)
    print("NEXUS ABYSS: ISOLATION FOREST ANOMALIES ENDPOINT VERIFICATION", flush=True)
    print("=" * 70, flush=True)

    # 1. Test GET /api/v1/earthquakes/anomalies with limit=5
    print("\n[TEST 1] Testing GET /api/v1/earthquakes/anomalies?limit=5 ...", flush=True)
    t0 = time.time()
    r = client.get("/api/v1/earthquakes/anomalies?limit=5")
    print(f"  -> Returned status {r.status_code} in {time.time() - t0:.2f}s", flush=True)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
    data = r.json()
    assert isinstance(data, list), f"Expected list response, got {type(data)}"
    assert len(data) == 5, f"Expected 5 records, got {len(data)}"
    print(f"  -> Returned {len(data)} items successfully.", flush=True)

    required_keys = [
        "usgs_id",
        "earthquake_location",
        "magnitude",
        "depth",
        "cable_distance",
        "tsunami_status",
        "anomaly_score",
        "threat_level",
        "is_anomaly",
    ]

    for idx, item in enumerate(data):
        for k in required_keys:
            assert k in item, f"Key '{k}' missing from item {idx}: {item}"
        
        # Verify values & types
        assert isinstance(item["usgs_id"], str) and len(item["usgs_id"]) > 0
        assert isinstance(item["earthquake_location"], str)
        assert isinstance(item["magnitude"], (int, float))
        assert isinstance(item["depth"], (int, float)) and item["depth"] >= 0
        assert isinstance(item["cable_distance"], (int, float)) and item["cable_distance"] >= 0
        assert isinstance(item["tsunami_status"], bool)
        assert isinstance(item["anomaly_score"], (int, float)) and 0.0 <= item["anomaly_score"] <= 1.0
        assert item["threat_level"] in ["NORMAL", "ELEVATED", "CRITICAL"]
        assert isinstance(item["is_anomaly"], bool)

    print("  -> All 9 required fields and data constraints validated successfully!", flush=True)
    print("\n  Sample record:", flush=True)
    print(json.dumps(data[0], indent=2), flush=True)

    # 2. Test default limit (limit=100)
    print("\n[TEST 2] Testing GET /api/v1/earthquakes/anomalies (default limit=100) ...", flush=True)
    t0 = time.time()
    r = client.get("/api/v1/earthquakes/anomalies")
    print(f"  -> Returned status {r.status_code} in {time.time() - t0:.2f}s", flush=True)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data_100 = r.json()
    assert len(data_100) == 100, f"Expected 100 records, got {len(data_100)}"
    anomalies_flagged = [item for item in data_100 if item["is_anomaly"]]
    critical_flagged = [item for item in data_100 if item["threat_level"] == "CRITICAL"]
    elevated_flagged = [item for item in data_100 if item["threat_level"] == "ELEVATED"]
    print(f"  -> Total records returned: {len(data_100)}", flush=True)
    print(f"  -> Flagged anomalies: {len(anomalies_flagged)}", flush=True)
    print(f"  -> Critical threats: {len(critical_flagged)}", flush=True)
    print(f"  -> Elevated threats: {len(elevated_flagged)}", flush=True)
    print("  -> TEST 2 PASSED!", flush=True)

    # 3. Test parameter boundary validation
    print("\n[TEST 3] Testing limit validation boundaries ...", flush=True)
    r_zero = client.get("/api/v1/earthquakes/anomalies?limit=0")
    assert r_zero.status_code == 400, f"Expected 400 for limit=0, got {r_zero.status_code}"
    print("  -> limit=0 correctly rejected with HTTP 400.", flush=True)

    r_neg = client.get("/api/v1/earthquakes/anomalies?limit=-5")
    assert r_neg.status_code == 400, f"Expected 400 for limit=-5, got {r_neg.status_code}"
    print("  -> limit=-5 correctly rejected with HTTP 400.", flush=True)

    r_over = client.get("/api/v1/earthquakes/anomalies?limit=1001")
    assert r_over.status_code == 400, f"Expected 400 for limit=1001, got {r_over.status_code}"
    print("  -> limit=1001 correctly rejected with HTTP 400.", flush=True)
    print("  -> TEST 3 PASSED!", flush=True)

    # 4. Confirm existing endpoints still work
    print("\n[TEST 4] Confirming existing endpoints continue to work ...", flush=True)
    
    # 4a. Root endpoint
    t0 = time.time()
    r_root = client.get("/")
    assert r_root.status_code == 200
    print(f"  -> GET / : {r_root.json()} ({time.time() - t0:.2f}s)", flush=True)

    # 4b. Earthquake count
    t0 = time.time()
    r_count = client.get("/api/v1/earthquakes/count")
    assert r_count.status_code == 200
    print(f"  -> GET /api/v1/earthquakes/count : {r_count.json()} ({time.time() - t0:.2f}s)", flush=True)

    # 4c. Primary earthquakes list
    t0 = time.time()
    r_eq = client.get("/api/v1/earthquakes/?limit=5")
    assert r_eq.status_code == 200
    print(f"  -> GET /api/v1/earthquakes/?limit=5 : {len(r_eq.json())} earthquakes ({time.time() - t0:.2f}s)", flush=True)

    # 4d. Hazard assessment
    t0 = time.time()
    r_hazard = client.get("/api/v1/earthquakes/hazard-assessment?limit=5")
    assert r_hazard.status_code == 200
    hazard_json = r_hazard.json()
    assert "assessments" in hazard_json
    print(f"  -> GET /api/v1/earthquakes/hazard-assessment?limit=5 : {len(hazard_json['assessments'])} assessments ({time.time() - t0:.2f}s)", flush=True)

    # 4e. ShakeMap endpoint
    sample_id = data[0]["usgs_id"]
    t0 = time.time()
    r_sm = client.get(f"/api/v1/earthquakes/{sample_id}/shakemap")
    assert r_sm.status_code == 200
    print(f"  -> GET /api/v1/earthquakes/{sample_id}/shakemap : status {r_sm.status_code} ({time.time() - t0:.2f}s)", flush=True)

    print("\n" + "=" * 70, flush=True)
    print("ALL TESTS PASSED! PHASE 2 API INTEGRATION VERIFIED SUCCESSFULLY!", flush=True)
    print("=" * 70, flush=True)

if __name__ == "__main__":
    test_anomaly_endpoint()
