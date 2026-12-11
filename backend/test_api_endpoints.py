import sys
from fastapi.testclient import TestClient
from app.main import app
from app.services.shakemap_service import SHAKEMAP_DISCLAIMER

client = TestClient(app)

def test_api():
    print("=" * 60)
    print("NEXUS ABYSS: API ENDPOINTS VERIFICATION")
    print("=" * 60)

    # 1. Root health check
    print("\n[API 1] Testing GET / ...")
    r = client.get("/")
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    print(f"  -> Response: {r.json()}")

    # 2. Hazard assessment with ShakeMap fields
    print("\n[API 2] Testing GET /api/v1/earthquakes/hazard-assessment ...")
    r = client.get("/api/v1/earthquakes/hazard-assessment?limit=5")
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert "assessments" in data
    assert "shakemap_disclaimer" in data
    assert len(data["assessments"]) > 0
    sample = data["assessments"][0]
    print(f"  -> Sample event: {sample['usgs_id']} - {sample['location']}")
    print(f"  -> ShakeMap fields present: PGA={sample.get('pga')}, PGV={sample.get('pgv')}, MMI={sample.get('mmi')}, Available={sample.get('shakemap_available')}")
    assert "pga" in sample
    assert "pgv" in sample
    assert "mmi" in sample
    assert "shakemap_available" in sample
    assert sample["cable_risk_category"] in ["HIGH", "MODERATE", "LOW", None]
    print("  -> API 2 PASSED: /hazard-assessment returns official ShakeMap parameters & disclaimer.")

    # 3. Specific event ShakeMap endpoint
    print(f"\n[API 3] Testing GET /api/v1/earthquakes/{sample['usgs_id']}/shakemap ...")
    r = client.get(f"/api/v1/earthquakes/{sample['usgs_id']}/shakemap")
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    sm_data = r.json()
    print(f"  -> Returned ShakeMap: Available={sm_data['shakemap_available']}, PGA={sm_data['pga']}, PGV={sm_data['pgv']}, MMI={sm_data['mmi']}")
    assert sm_data["usgs_id"] == sample["usgs_id"]
    assert "disclaimer" in sm_data
    assert "seafloor" in sm_data["disclaimer"]
    print("  -> API 3 PASSED: Event-specific ShakeMap endpoint verified.")

    # 4. Missing event ShakeMap endpoint
    print("\n[API 4] Testing GET /api/v1/earthquakes/non_existent_9999/shakemap ...")
    r = client.get("/api/v1/earthquakes/non_existent_9999/shakemap")
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    missing_data = r.json()
    print(f"  -> Returned for missing: Available={missing_data['shakemap_available']}, PGA={missing_data['pga']}, PGV={missing_data['pgv']}")
    assert missing_data["shakemap_available"] is False
    assert missing_data["pga"] is None
    assert missing_data["pgv"] is None
    assert missing_data["mmi"] is None
    print("  -> API 4 PASSED: Missing ShakeMap product handled gracefully without fabrication.")

    # 5. Sync batch ShakeMaps endpoint
    print("\n[API 5] Testing POST /api/v1/earthquakes/shakemap/sync-batch ...")
    r = client.post("/api/v1/earthquakes/shakemap/sync-batch?limit=3")
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    batch_data = r.json()
    print(f"  -> Batch sync status: {batch_data['status']}, Processed: {batch_data['processed']}, Available: {batch_data['available_shakemaps']}")
    assert batch_data["status"] == "success"
    print("  -> API 5 PASSED: Batch sync ShakeMaps endpoint verified.")

    print("\n" + "=" * 60)
    print("ALL API ENDPOINTS VERIFIED SUCCESSFULLY!")
    print("=" * 60)

if __name__ == "__main__":
    test_api()
