
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.earthquakes import router as earthquake_router
from app.core.database import Base, engine
import app.models

# Create tables on startup if they don't exist
try:
    Base.metadata.create_all(bind=engine)
except Exception as e:
    print(f"Database table initialization warning: {e}")

app = FastAPI(
    title="NEXUS ABYSS API",
    description="Planetary intelligence and submarine cable risk analysis",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(
    earthquake_router,
    prefix="/api/v1"
)


@app.get("/")
def home():
    return {
        "message": "Welcome to NEXUS ABYSS API",
        "status": "running"
    }
