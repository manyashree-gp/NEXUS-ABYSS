
print("Starting database connection test...")

import os
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

try:
    engine = create_engine(DATABASE_URL)

    with engine.connect() as connection:
        result = connection.execute(
            text("SELECT PostGIS_Full_Version();")
        )
        print("Database connected successfully!")
        print("PostGIS version:")
        print(result.fetchone()[0])

except Exception as e:
    print("Database connection failed:")
    print(e)
