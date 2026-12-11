
import json
from pathlib import Path
from sqlalchemy import text
from app.core.database import engine

# Locate the GeoJSON file
BASE_DIR = Path(__file__).resolve().parent
GEOJSON_FILE = BASE_DIR / "data" / "cable-geo.json"


def import_cables():
    print("Reading submarine cable GeoJSON...")

    with open(GEOJSON_FILE, "r", encoding="utf-8") as file:
        geojson = json.load(file)

    features = geojson["features"]
    print(f"Found {len(features)} route features.")

    insert_sql = text("""
        INSERT INTO public.submarine_cables
        (cable_id, name, feature_id, color,
         landing_coordinates, geom, source)
        VALUES (
            :cable_id,
            :name,
            :feature_id,
            :color,
            CAST(:landing_coordinates AS JSONB),
            ST_SetSRID(
                ST_GeomFromGeoJSON(:geometry),
                4326
            ),
            'Undersea Cables GeoJSON'
        )
        ON CONFLICT (feature_id)
        DO UPDATE SET
            cable_id = EXCLUDED.cable_id,
            name = EXCLUDED.name,
            color = EXCLUDED.color,
            landing_coordinates = EXCLUDED.landing_coordinates,
            geom = EXCLUDED.geom,
            source = EXCLUDED.source;
    """)

    imported = 0

    with engine.begin() as connection:
        for feature in features:
            properties = feature["properties"]
            geometry = feature["geometry"]

            if geometry["type"] != "MultiLineString":
                raise ValueError(
                    f"Unexpected geometry for {properties.get('feature_id')}"
                )

            connection.execute(
                insert_sql,
                {
                    "cable_id": properties["id"],
                    "name": properties["name"],
                    "feature_id": properties["feature_id"],
                    "color": properties.get("color"),
                    "landing_coordinates": json.dumps(
                        properties.get("coordinates")
                    ),
                    "geometry": json.dumps(geometry),
                },
            )

            imported += 1

            if imported % 100 == 0:
                print(f"Processed {imported} routes...")

    print(f"Import completed: {imported} route features processed.")


if __name__ == "__main__":
    import_cables()
