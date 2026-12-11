from typing import Generator
from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker
from app.core.config import settings


# Create SQLAlchemy engine with connection pool settings
engine = create_engine(
    settings.sqlalchemy_database_uri,
    connect_args={
        "keepalives": 1,
        "keepalives_idle": 30,
        "keepalives_interval": 10,
        "keepalives_count": 5,
    },
    pool_pre_ping=True,  # Automatically reconnect if connection drops
    pool_size=5,
    max_overflow=10,
)

# Session factory for handling transactional database sessions
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Declarative Base for models
Base = declarative_base()


def get_db() -> Generator:
    """FastAPI dependency that provides a transactional database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def test_postgis_connection() -> dict:
    """
    Utility to verify database connectivity and confirm PostGIS extension availability.
    Returns version info or raises an exception.
    """
    with engine.connect() as connection:
        # Check standard database response
        db_result = connection.execute(text("SELECT version();")).scalar()
        
        # Check PostGIS spatial extension availability
        postgis_result = connection.execute(text("SELECT PostGIS_Version();")).scalar()
        
        return {
            "status": "connected",
            "postgres_version": db_result,
            "postgis_version": postgis_result,
        }
