
from sqlalchemy import (
    Column,
    Integer,
    String,
    Text,
    Boolean,
    DateTime,
    ForeignKey,
    JSON,
    Float,
    func,
)
from sqlalchemy.orm import relationship

from app.core.database import Base


class DataSource(Base):
    """Stores information about external data providers."""

    __tablename__ = "data_sources"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    slug = Column(String(100), unique=True, nullable=False, index=True)
    base_url = Column(String(500), nullable=True)
    description = Column(Text, nullable=True)
    license_info = Column(Text, nullable=True)
    attribution = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    ingestion_runs = relationship(
        "IngestionRun",
        back_populates="data_source"
    )


class IngestionRun(Base):
    """Tracks each attempt to collect data from an external source."""

    __tablename__ = "ingestion_runs"

    id = Column(Integer, primary_key=True, index=True)

    source_id = Column(
        Integer,
        ForeignKey("data_sources.id"),
        nullable=False
    )

    status = Column(String(30), default="pending", nullable=False)
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    completed_at = Column(DateTime(timezone=True), nullable=True)

    records_fetched = Column(Integer, default=0)
    records_saved = Column(Integer, default=0)

    error_message = Column(Text, nullable=True)
    metadata_json = Column(JSON, nullable=True)

    data_source = relationship(
        "DataSource",
        back_populates="ingestion_runs"
    )
class EarthquakeEvent(Base):
    """Stores earthquake observations collected from USGS."""

    __tablename__ = "earthquake_events"

    id = Column(Integer, primary_key=True, index=True)

    # Original USGS event identifier
    usgs_id = Column(String(100), unique=True, nullable=False, index=True)

    magnitude = Column(Float, nullable=True)
    place = Column(String(500), nullable=True)

    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    depth_km = Column(Float, nullable=True)

    # USGS event timestamp
    event_time = Column(DateTime(timezone=True), nullable=False)

    tsunami = Column(Boolean, default=False, nullable=False)
    event_url = Column(Text, nullable=True)

    fetched_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False
    )

