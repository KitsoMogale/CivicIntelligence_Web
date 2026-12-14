"""Authoring limits for new AI lessons, separate from saved document limits."""

MIN_TOUR_SECTIONS = 10
MAX_TOUR_SECTIONS = 60


def tour_section_bounds(depth):
    """Depth changes how much is explained, never the ten-section minimum."""
    maximum = {"quick": MIN_TOUR_SECTIONS, "standard": 12}.get(depth, MAX_TOUR_SECTIONS)
    return MIN_TOUR_SECTIONS, maximum
