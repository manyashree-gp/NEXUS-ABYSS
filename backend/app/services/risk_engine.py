
def calculate_earthquake_hazard(
    magnitude: float,
    depth_km: float,
    tsunami: bool
):
    """
    Preliminary earthquake hazard screening.
    This score is not a failure probability.
    """

    score = 0

    # Magnitude contribution
    if magnitude >= 7.0:
        score += 50
    elif magnitude >= 6.0:
        score += 40
    elif magnitude >= 5.0:
        score += 30
    elif magnitude >= 4.0:
        score += 20
    else:
        score += 10

    # Depth contribution
    if depth_km <= 30:
        score += 30
    elif depth_km <= 70:
        score += 20
    elif depth_km <= 300:
        score += 10
    else:
        score += 5

    # Tsunami contribution
    if tsunami:
        score += 20

    score = min(score, 100)

    if score >= 70:
        category = "HIGH"
    elif score >= 40:
        category = "MODERATE"
    else:
        category = "LOW"

    return {
        "hazard_score": score,
        "hazard_category": category
    }


# --------------------------------------------------
# CABLE FAILURE RISK SCREENING
# --------------------------------------------------

def calculate_cable_failure_risk(
    magnitude: float,
    depth_km: float,
    tsunami: bool,
    cable_distance_km: float
):
    """
    Preliminary cable failure risk screening index.

    Combines earthquake hazard and cable proximity.
    This is NOT a measured probability of cable failure.
    """

    # Step 1: Calculate earthquake hazard
    hazard = calculate_earthquake_hazard(
        magnitude=magnitude,
        depth_km=depth_km,
        tsunami=tsunami
    )

    hazard_score = hazard["hazard_score"]

    # Step 2: Calculate cable proximity score
    if cable_distance_km <= 10:
        proximity_score = 100
    elif cable_distance_km <= 25:
        proximity_score = 80
    elif cable_distance_km <= 50:
        proximity_score = 60
    elif cable_distance_km <= 100:
        proximity_score = 30
    else:
        proximity_score = 10

    # Step 3: Combine the scores
    risk_score = (
        0.60 * hazard_score +
        0.40 * proximity_score
    )

    risk_score = round(min(risk_score, 100), 2)

    # Step 4: Assign screening category
    if risk_score >= 70:
        risk_category = "HIGH"
    elif risk_score >= 40:
        risk_category = "MODERATE"
    else:
        risk_category = "LOW"

    return {
        "earthquake_hazard_score": hazard_score,
        "earthquake_hazard_category": hazard["hazard_category"],
        "cable_distance_km": cable_distance_km,
        "cable_proximity_score": proximity_score,
        "cable_risk_score": risk_score,
        "cable_risk_category": risk_category,
        "assessment_type": "PRELIMINARY_SCREENING_NOT_FAILURE_PROBABILITY"
    }
