
from app.ingestion.connectors.usgs import fetch_earthquakes

if __name__ == "__main__":
    events = fetch_earthquakes()

    print("Total earthquakes fetched:", len(events))

    for event in events[:5]:
        print(event)
