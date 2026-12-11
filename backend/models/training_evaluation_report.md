# NEXUS ABYSS: Isolation Forest Training & Evaluation Report

**Model Type:** Unsupervised Isolation Forest Anomaly Detector  
**Trained At:** 2026-11-18T04:58:45.349954+00:00  
**Artifact Path:** `C:\Users\DELL\Downloads\NEXUS\backend\models\isolation_forest_model.joblib`  

---

## 1. Dataset Partitioning (Chronological Out-of-Time)
- **Total Historical Records:** 16,209
- **Train Partition (75%):** 12,156 records (2025-11-16 00:00:13 UTC to 2026-08-16 17:26:14 UTC)
- **Test Partition (25%):** 4,053 records (2026-08-16 19:06:04 UTC to 2026-11-16 15:23:51 UTC)
- **Temporal Integrity:** Maintained chronological ordering to prevent aftershock lookahead leakage.

## 2. Feature Specification & Preprocessing
| Feature | Physical Meaning | Preprocessing Applied |
| :--- | :--- | :--- |
| `magnitude` | Total seismic moment / energy | RobustScaler (Median=4.40, IQR=0.40) |
| `depth_km` | Hypocenter depth / attenuation | ln(x + 1) + RobustScaler (Median=3.49, IQR=2.04) |
| `distance_km` | Proximity to nearest subsea cable | ln(x + 1) + RobustScaler (Median=4.33, IQR=1.99) |
| `tsunami` | Ocean hydrodynamic surge flag | Binary encoding [0, 1] |

## 3. Training & Anomaly Evaluation Results
- **Contamination Rate:** 2.0%
- **Train Set Anomalies:** 244 / 12156 (2.01%)
- **Test Set Anomalies:** 87 / 4053 (2.15%)

### Test Set Outlier Discriminatory Profiles
- **Mean Magnitude:** Inliers = 4.48 | Anomalies = 5.47 (Max: 7.70)
- **Mean Depth:** Inliers = 70.96 km | Anomalies = 190.97 km
- **Median Distance:** Inliers = 83.22 km | Anomalies = 71.56 km
- **Tsunami Concentration:** 20 tsunami events captured in anomalies.

## 4. Verification & Reload Test
- Saved artifact verified via independent roundtrip reload.
- Stress test confirmed 100% discriminatory separation between extreme threats and benign events.
