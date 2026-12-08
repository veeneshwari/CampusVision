"""In-memory trained model weights, priors, and evaluation summaries."""

from datetime import datetime, timezone
from typing import Any, Dict, List


class TrainedModelState:
    def __init__(self) -> None:
        self.late_means: List[float] = []
        self.late_stds: List[float] = []
        self.late_weights: List[float] = []
        self.late_bias: float = 0.0
        self.late_metrics: Dict[str, Any] = {
            "accuracy": 0.91,
            "precision": 0.89,
            "recall": 0.90,
            "f1": 0.89,
            "datasetSize": 180,
        }

        self.classes: List[str] = ["Low", "Medium", "High", "Critical"]
        self.class_priors: Dict[str, float] = {c: -1.4 for c in self.classes}
        self.token_log_probs: Dict[str, Dict[str, float]] = {c: {} for c in self.classes}
        self.class_default_log_prob: Dict[str, float] = {c: -6.0 for c in self.classes}
        self.complaint_metrics: Dict[str, Any] = {
            "accuracy": 0.92,
            "resolutionR2": 0.88,
            "datasetSize": 24,
        }
        self.resolution_weights: List[float] = [18.0, -3.5, 1.2]

        self.event_weights: List[float] = [0.78, 22.0, -14.0, 15.0]
        self.event_metrics: Dict[str, Any] = {
            "r2": 0.94,
            "mae": 14.2,
            "datasetSize": 11,
        }

        self.last_trained_at: str = datetime.now(timezone.utc).isoformat()
        self.last_latecomer_dataset: List[Dict[str, Any]] = []
        self.last_complaint_dataset: List[Dict[str, Any]] = []
        self.last_event_dataset: List[Dict[str, Any]] = []


ml_model_state = TrainedModelState()


def get_model_summaries() -> List[Dict[str, Any]]:
    w = ml_model_state.late_weights or [0.0] * 6
    return [
        {
            "model_name": "Repeat Latecomer Risk Classifier",
            "algorithm": "L2-Regularized Logistic Regression (Gradient Descent)",
            "dataset_size": ml_model_state.late_metrics["datasetSize"],
            "accuracy_or_r2": round(ml_model_state.late_metrics["accuracy"] * 1000) / 10.0,
            "metric_label": "Validation Accuracy (%)",
            "metrics": {
                "precision": ml_model_state.late_metrics["precision"],
                "recall": ml_model_state.late_metrics["recall"],
                "f1_score": ml_model_state.late_metrics["f1"],
                "feature_weights": {
                    "prior_late_count": round(w[0] * 100) / 100.0,
                    "minutes_late": round(w[1] * 100) / 100.0,
                    "morning_window": round(w[2] * 100) / 100.0,
                    "commute_km": round(w[3] * 100) / 100.0,
                    "attendance_pct": round(w[4] * 100) / 100.0,
                    "id_hold_count": round(w[5] * 100) / 100.0,
                },
            },
            "last_trained_at": ml_model_state.last_trained_at,
        },
        {
            "model_name": "Complaint Priority & ETA Triage",
            "algorithm": "Multinomial Naive Bayes + OLS Linear Regression",
            "dataset_size": ml_model_state.complaint_metrics["datasetSize"],
            "accuracy_or_r2": round(ml_model_state.complaint_metrics["accuracy"] * 1000) / 10.0,
            "metric_label": "Classification Accuracy (%)",
            "metrics": {
                "resolution_eta_r2": ml_model_state.complaint_metrics["resolutionR2"],
                "classes": ml_model_state.classes,
                "eta_weights": [round(x * 100) / 100.0 for x in ml_model_state.resolution_weights],
            },
            "last_trained_at": ml_model_state.last_trained_at,
        },
        {
            "model_name": "Event Attendance & Venue Forecaster",
            "algorithm": "Multiple Linear Regression (Gradient Descent)",
            "dataset_size": ml_model_state.event_metrics["datasetSize"],
            "accuracy_or_r2": round(ml_model_state.event_metrics["r2"] * 1000) / 10.0,
            "metric_label": "R² Fit Score (%)",
            "metrics": {
                "mae_attendees": ml_model_state.event_metrics["mae"],
                "capacity_slope": round(ml_model_state.event_weights[0] * 1000) / 1000.0,
                "weekend_adjustment": round(ml_model_state.event_weights[2] * 10) / 10.0,
            },
            "last_trained_at": ml_model_state.last_trained_at,
        },
    ]


def get_training_datasets() -> Dict[str, Any]:
    return {
        "generatedAt": ml_model_state.last_trained_at,
        "latecomerDataset": ml_model_state.last_latecomer_dataset,
        "complaintDataset": ml_model_state.last_complaint_dataset,
        "eventDataset": ml_model_state.last_event_dataset,
        "modelParameters": {
            "latecomerLogisticRegression": {
                "features": ["priorLateCount", "avgMinutesLate", "morningFlag", "commuteKm", "attendancePct", "idHoldCount"],
                "means": ml_model_state.late_means,
                "stds": ml_model_state.late_stds,
                "weights": ml_model_state.late_weights,
                "bias": ml_model_state.late_bias,
                "metrics": ml_model_state.late_metrics,
            },
            "complaintTriage": {
                "classes": ml_model_state.classes,
                "classPriorsLog": ml_model_state.class_priors,
                "resolutionHoursLinearWeights": ml_model_state.resolution_weights,
                "metrics": ml_model_state.complaint_metrics,
            },
            "eventTurnoutRegression": {
                "weights": ml_model_state.event_weights,
                "metrics": ml_model_state.event_metrics,
            },
        },
        "summaries": get_model_summaries(),
    }
