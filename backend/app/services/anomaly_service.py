"""
NEXUS ABYSS: Subsea Seismic Anomaly Detection Service
Exposes inference capability for the trained Isolation Forest model.
Does not alter or replace risk_engine.py; operates as an advanced ML scoring layer.
"""

import os
import numpy as np
import joblib
from typing import Dict, Any, Optional, List

DEFAULT_MODEL_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "models",
    "isolation_forest_model.joblib"
)


class SubseaSeismicAnomalyDetector:
    """
    Inference service for the trained Isolation Forest seismic-cable risk anomaly detector.
    """

    def __init__(self, model_path: Optional[str] = None):
        self.model_path = model_path or DEFAULT_MODEL_PATH
        self.model_bundle: Optional[Dict[str, Any]] = None
        self.model = None
        self.scaler = None
        self.score_min = -0.2
        self.score_max = 0.2
        self._is_loaded = False
        self.load()

    def load(self) -> bool:
        """Loads the serialized model bundle from disk."""
        if not os.path.exists(self.model_path):
            self._is_loaded = False
            return False

        try:
            self.model_bundle = joblib.load(self.model_path)
            self.model = self.model_bundle["model"]
            self.scaler = self.model_bundle["scaler"]
            self.score_min = self.model_bundle.get("score_min", -0.2)
            self.score_max = self.model_bundle.get("score_max", 0.2)
            self._is_loaded = True
            return True
        except Exception as e:
            print(f"[!] Error loading Isolation Forest model from {self.model_path}: {e}")
            self._is_loaded = False
            return False

    @property
    def is_ready(self) -> bool:
        return self._is_loaded and self.model is not None and self.scaler is not None

    def predict(
        self,
        magnitude: float,
        depth_km: float,
        distance_km: float,
        tsunami: bool
    ) -> Dict[str, Any]:
        """
        Calculates anomaly status and normalized anomaly score for a seismic-cable event.

        Returns:
            dict containing:
                - is_anomaly (bool): True if flagged as a multi-dimensional outlier
                - anomaly_score (float): Normalized score from 0.0 (normal) to 1.0 (extreme outlier)
                - threat_level (str): 'NORMAL', 'ELEVATED', or 'CRITICAL'
                - raw_score (float): Raw Isolation Forest decision function score
        """
        if not self.is_ready:
            raise RuntimeError("Isolation Forest model is not loaded")

        # 1. Transform continuous features using Log1p
        log_depth = np.log1p(max(0.0, float(depth_km)))
        log_dist = np.log1p(max(0.0, float(distance_km)))
        tsunami_val = 1.0 if tsunami else 0.0

        raw_vec = np.array([[float(magnitude), log_depth, log_dist]])
        scaled_cont = self.scaler.transform(raw_vec)
        feature_vec = np.column_stack([scaled_cont, np.array([[tsunami_val]])])

        # 2. Score with Isolation Forest
        pred = self.model.predict(feature_vec)[0]  # -1 = anomaly, 1 = normal
        raw_score = float(self.model.decision_function(feature_vec)[0])

        # 3. Normalize score to 0..1 (higher = more anomalous)
        denom = (self.score_max - self.score_min) if (self.score_max != self.score_min) else 1.0
        norm_score = float(np.clip((self.score_max - raw_score) / denom, 0.0, 1.0))

        # 4. Threat level classification
        if pred == -1 and norm_score >= 0.70:
            threat_level = "CRITICAL"
        elif pred == -1 or norm_score >= 0.50:
            threat_level = "ELEVATED"
        else:
            threat_level = "NORMAL"

        return {
            "is_anomaly": bool(pred == -1),
            "anomaly_score": round(norm_score, 4),
            "threat_level": threat_level,
            "raw_score": round(raw_score, 4),
            "model_version": self.model_bundle.get("version", "1.0.0") if self.model_bundle else "unknown"
        }

    def predict_batch(
        self,
        records: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """
        Calculates anomaly status and normalized anomaly scores for a batch of seismic-cable events.
        Vectorized for high-performance sub-second scoring of up to 1000 records.
        """
        if not self.is_ready:
            raise RuntimeError("Isolation Forest model is not loaded")

        if not records:
            return []

        # 1. Transform continuous features using Log1p vectorized
        mags = np.array([float(r["magnitude"]) for r in records], dtype=np.float64)
        depths = np.log1p(np.maximum(0.0, [float(r["depth_km"]) for r in records], dtype=np.float64))
        dists = np.log1p(np.maximum(0.0, [float(r["distance_km"]) for r in records], dtype=np.float64))
        tsunamis = np.array([[1.0 if r.get("tsunami") else 0.0] for r in records], dtype=np.float64)

        cont_vec = np.column_stack([mags, depths, dists])
        scaled_cont = self.scaler.transform(cont_vec)
        feature_vec = np.column_stack([scaled_cont, tsunamis])

        # 2. Score with Isolation Forest in batch
        preds = self.model.predict(feature_vec)
        raw_scores = self.model.decision_function(feature_vec)

        # 3. Normalize scores to 0..1 (higher = more anomalous)
        denom = (self.score_max - self.score_min) if (self.score_max != self.score_min) else 1.0
        norm_scores = np.clip((self.score_max - raw_scores) / denom, 0.0, 1.0)

        # 4. Threat level classification
        version_str = self.model_bundle.get("version", "1.0.0") if self.model_bundle else "unknown"
        results = []
        for i in range(len(records)):
            pred = preds[i]
            norm_score = float(norm_scores[i])
            raw_score = float(raw_scores[i])

            if pred == -1 and norm_score >= 0.70:
                threat_level = "CRITICAL"
            elif pred == -1 or norm_score >= 0.50:
                threat_level = "ELEVATED"
            else:
                threat_level = "NORMAL"

            results.append({
                "is_anomaly": bool(pred == -1),
                "anomaly_score": round(norm_score, 4),
                "threat_level": threat_level,
                "raw_score": round(raw_score, 4),
                "model_version": version_str
            })

        return results


# Singleton instance for application reuse
anomaly_detector = SubseaSeismicAnomalyDetector()
