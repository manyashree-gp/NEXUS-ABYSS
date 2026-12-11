from sqlalchemy import (
    Column,
    Integer,
    String,
    Float,
    DateTime,
    Boolean,
    ForeignKey,
    Text,
    func,
)
from sqlalchemy.orm import relationship

from app.core.database import Base


class EarthquakeShakeMap(Base):
    """
    Stores official USGS ShakeMap ground-motion products for an earthquake event.

    Disclaimer: USGS ShakeMap ground-motion parameters (PGA, PGV, MMI) are derived
    primarily from land-based seismological instrumentation and empirical attenuation
    models. They may not represent actual offshore seafloor ground motion.
    """

    __tablename__ = "earthquake_shakemaps"

    id = Column(Integer, primary_key=True, index=True)

    usgs_id = Column(
        String(100),
        ForeignKey("earthquake_events.usgs_id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )

    # Official USGS ground-motion parameters (None if no ShakeMap product available)
    pga = Column(Float, nullable=True)  # Peak Ground Acceleration (%g)
    pgv = Column(Float, nullable=True)  # Peak Ground Velocity (cm/s)
    mmi = Column(Float, nullable=True)  # Instrumental Intensity (Modified Mercalli Intensity)

    # ShakeMap metadata
    shakemap_available = Column(Boolean, default=False, nullable=False)
    product_version = Column(Integer, nullable=True)
    process_timestamp = Column(DateTime(timezone=True), nullable=True)
    update_time = Column(DateTime(timezone=True), nullable=True)
    map_status = Column(String(50), nullable=True)  # e.g., "reviewed", "automatic"
    event_url = Column(Text, nullable=True)

    fetched_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    # Relationship back to EarthquakeEvent
    earthquake = relationship("EarthquakeEvent", backref="shakemap_product")
