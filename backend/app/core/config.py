import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

# Base directory for backend (where .env lives)
BASE_DIR = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env file."""

    # Project metadata
    PROJECT_NAME: str = "NEXUS ABYSS"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    API_V1_PREFIX: str = "/api/v1"

    # Database: Supabase / PostgreSQL + PostGIS
    # Note: SQLAlchemy requires postgresql+psycopg2:// dialect
    DATABASE_URL: str

    # External APIs
    COPERNICUS_USERNAME: str = ""
    COPERNICUS_PASSWORD: str = ""
    PEERINGDB_API_KEY: str = ""
    RIPESTAT_API_URL: str = "https://stat.ripe.net/data/"
    USGS_EARTHQUAKE_FEED_URL: str = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/"

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def sqlalchemy_database_uri(self) -> str:
        """Ensure database URL has the correct postgresql+psycopg2 dialect prefix."""
        url = self.DATABASE_URL
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg2://", 1)
        if url.startswith("postgresql://") and not url.startswith("postgresql+psycopg2://"):
            return url.replace("postgresql://", "postgresql+psycopg2://", 1)
        return url


# Global singleton settings instance
settings = Settings()
