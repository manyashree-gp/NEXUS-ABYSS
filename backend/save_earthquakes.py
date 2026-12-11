
from datetime import datetime, timezone

from app.core.database import SessionLocal
from app.models.ingestion import EarthquakeEvent
from app.ingestion.connectors.usgs import fetch_earthquakes


def save_earthquake_data():
    db = SessionLocal()

    try:
        events = fetch_earthquakes()
        saved_count = 0
        updated_count = 0

        for event in events:
            usgs_id = event.get("usgs_id")
            latitude = event.get("latitude")
            longitude = event.get("longitude")

            if not usgs_id or latitude is None or longitude is None:
                continue

            event_time = datetime.fromtimestamp(
                event["time"] / 1000,
                tz=timezone.utc
            )

            earthquake = db.query(EarthquakeEvent).filter_by(
                usgs_id=usgs_id
            ).first()

            if earthquake is None:
                earthquake = EarthquakeEvent(
                    usgs_id=usgs_id,
                    magnitude=event.get("magnitude"),
                    place=event.get("place"),
                    latitude=latitude,
                    longitude=longitude,
                    depth_km=event.get("depth_km"),
                    event_time=event_time,
                    tsunami=bool(event.get("tsunami", 0)),
                    event_url=event.get("event_url")
                )
                db.add(earthquake)
                saved_count += 1

            else:
                earthquake.magnitude = event.get("magnitude")
                earthquake.place = event.get("place")
                earthquake.latitude = latitude
                earthquake.longitude = longitude
                earthquake.depth_km = event.get("depth_km")
                earthquake.event_time = event_time
                earthquake.tsunami = bool(event.get("tsunami", 0))
                earthquake.event_url = event.get("event_url")
                updated_count += 1

        db.commit()

        print("Earthquake ingestion completed!")
        print("New records saved:", saved_count)
        print("Existing records updated:", updated_count)
        print("Total records fetched:", len(events))

    except Exception as error:
        db.rollback()
        print("Error saving earthquake data:", error)

    finally:
        db.close()


if __name__ == "__main__":
    save_earthquake_data()
