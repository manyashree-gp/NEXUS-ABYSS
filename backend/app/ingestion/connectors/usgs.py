import logging
from typing import List, Dict, Any
import httpx
from tenacity import retry, stop_after_attempt, wait_exponential

logger = logging.getLogger(__name__)

USGS_API_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
USGS_LIVE_FEED_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson"


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=2, max=10),
    reraise=False
)
def fetch_live_earthquakes() -> List[Dict[str, Any]]:
    """
    Fetch official real-time earthquake observations from USGS (past hour feed).
    Returns a list of parsed, normalized earthquake dictionaries.
    """
    try:
        with httpx.Client(timeout=15.0) as client:
            response = client.get(USGS_LIVE_FEED_URL)
            response.raise_for_status()
            data = response.json()

        earthquakes: List[Dict[str, Any]] = []

        for feature in data.get("features", []):
            usgs_id = feature.get("id")
            properties = feature.get("properties", {})
            geometry = feature.get("geometry", {})
            coordinates = geometry.get("coordinates", [])

            if not usgs_id or len(coordinates) < 3:
                continue

            # Ensure coordinates are numeric
            lon = coordinates[0]
            lat = coordinates[1]
            depth = coordinates[2]

            if lon is None or lat is None:
                continue

            earthquakes.append({
                "usgs_id": str(usgs_id),
                "magnitude": properties.get("mag"),
                "place": properties.get("place") or "Unknown Region",
                "time": properties.get("time"),
                "longitude": float(lon),
                "latitude": float(lat),
                "depth_km": float(depth) if depth is not None else 10.0,
                "tsunami": bool(properties.get("tsunami", 0)),
                "event_url": properties.get("url") or f"https://earthquake.usgs.gov/earthquakes/eventpage/{usgs_id}",
            })

        return earthquakes
    except Exception as exc:
        logger.warning(f"USGS live feed fetch error: {exc}")
        return []


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=2, max=10)
)
def fetch_earthquakes(
    start_time="2026-10-01",
    end_time="2026-11-02",
    min_magnitude=4.0,
    limit=100
):
    """
    Fetch historical earthquake observations from the USGS FDSNWS API.
    """
    params = {
        "format": "geojson",
        "starttime": start_time,
        "endtime": end_time,
        "minmagnitude": min_magnitude,
        "limit": limit,
        "orderby": "time"
    }

    with httpx.Client(timeout=30.0) as client:
        response = client.get(USGS_API_URL, params=params)
        response.raise_for_status()
        data = response.json()

    earthquakes = []

    for feature in data.get("features", []):
        properties = feature.get("properties", {})
        coordinates = feature.get("geometry", {}).get("coordinates", [])

        if len(coordinates) < 3:
            continue

        earthquakes.append({
            "usgs_id": feature.get("id"),
            "magnitude": properties.get("mag"),
            "place": properties.get("place"),
            "time": properties.get("time"),
            "longitude": coordinates[0],
            "latitude": coordinates[1],
            "depth_km": coordinates[2],
            "tsunami": properties.get("tsunami", 0),
            "event_url": properties.get("url")
        })

    return earthquakes


@retry(
    stop=stop_after_attempt(5),
    wait=wait_exponential(multiplier=1, min=2, max=30),
    reraise=True
)
def fetch_historical_earthquakes_chunk(
    start_time: str,
    end_time: str,
    min_magnitude: float = 4.0,
    limit: int = 20000
) -> List[Dict[str, Any]]:
    """
    Fetch a discrete historical time window of global earthquakes from the USGS FDSNWS API.
    Supports robust retry with exponential backoff and validates spatial coordinates.
    """
    params = {
        "format": "geojson",
        "starttime": start_time,
        "endtime": end_time,
        "minmagnitude": min_magnitude,
        "orderby": "time-asc",
        "limit": limit
    }

    with httpx.Client(timeout=45.0) as client:
        response = client.get(USGS_API_URL, params=params)
        response.raise_for_status()
        data = response.json()

    earthquakes: List[Dict[str, Any]] = []

    for feature in data.get("features", []):
        usgs_id = feature.get("id")
        properties = feature.get("properties", {})
        geometry = feature.get("geometry", {})
        coordinates = geometry.get("coordinates", [])

        if not usgs_id or len(coordinates) < 3:
            continue

        lon = coordinates[0]
        lat = coordinates[1]
        depth = coordinates[2]

        if lon is None or lat is None:
            continue

        earthquakes.append({
            "usgs_id": str(usgs_id),
            "magnitude": properties.get("mag"),
            "place": properties.get("place") or "Unknown Region",
            "time": properties.get("time"),
            "longitude": float(lon),
            "latitude": float(lat),
            "depth_km": float(depth) if depth is not None else 10.0,
            "tsunami": bool(properties.get("tsunami", 0)),
            "event_url": properties.get("url") or f"https://earthquake.usgs.gov/earthquakes/eventpage/{usgs_id}",
        })

    return earthquakes
