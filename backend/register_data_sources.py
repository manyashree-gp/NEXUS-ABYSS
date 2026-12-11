
from app.core.database import SessionLocal
from app.models.ingestion import DataSource

SOURCES = [
    {
        "name": "Copernicus",
        "slug": "copernicus",
        "base_url": "https://catalogue.dataspace.copernicus.eu/odata/v1",
        "description": "Earth observation and satellite imagery data.",
        "license_info": "Check Copernicus Data Space terms before reuse.",
        "attribution": "Source: Copernicus Data Space Ecosystem",
    },
    {
        "name": "PeeringDB",
        "slug": "peeringdb",
        "base_url": "https://www.peeringdb.com/api",
        "description": "Internet exchange and network infrastructure information.",
        "license_info": "Check PeeringDB terms before reuse.",
        "attribution": "Source: PeeringDB",
    },
    {
        "name": "RIPEstat",
        "slug": "ripestat",
        "base_url": "https://stat.ripe.net/data/",
        "description": "Internet routing, IP address and network statistics.",
        "license_info": "Check RIPE NCC terms before reuse.",
        "attribution": "Source: RIPE NCC RIPEstat",
    },
    {
        "name": "USGS Earthquake Feed",
        "slug": "usgs-earthquake",
        "base_url": "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/",
        "description": "Earthquake events and geospatial information.",
        "license_info": "Check USGS data usage and attribution guidance.",
        "attribution": "Source: USGS Earthquake Hazards Program",
    },
]


def register_sources():
    db = SessionLocal()

    try:
        added = 0
        existing = 0

        for source in SOURCES:
            record = (
                db.query(DataSource)
                .filter_by(slug=source["slug"])
                .first()
            )

            if record:
                print(f"Already registered: {source['name']}")
                existing += 1
                continue

            db.add(DataSource(**source))
            print(f"Registering: {source['name']}")
            added += 1

        db.commit()

        print("\nRegistration completed!")
        print("New sources:", added)
        print("Already existing:", existing)

    except Exception as error:
        db.rollback()
        print("Registration failed:", error)

    finally:
        db.close()


if __name__ == "__main__":
    register_sources()
