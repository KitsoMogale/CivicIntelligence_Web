import pytest

from backend.reference import country_facts, country_reference, find_country


@pytest.mark.parametrize("query", [
    "US", "us", "USA", "usa", "U.S.", "U.S.A.", "United States",
    "United States of America", "  united   states  ",
])
def test_united_states_names_and_codes_resolve_to_the_same_reference(query):
    reference = country_reference(query)
    assert reference["code"] == "US"
    assert reference["name"] == "United States of America"
    assert reference["areas"] == country_reference("US")["areas"]
    assert country_facts(query)["country"] == "US"


@pytest.mark.parametrize("query, code", [
    ("GBR", "GB"), ("ZAF", "ZA"), ("ken", "KE"), ("Z.A.F.", "ZA"),
    ("United States Virgin Islands", "VI"), ("VIR", "VI"),
])
def test_country_resolution_preserves_existing_names_and_iso_codes(query, code):
    assert find_country(query)["code"] == code


@pytest.mark.parametrize("query", [None, "", "Atlantis", "United", "America", "U.S. government"])
def test_country_resolution_rejects_unknown_and_ambiguous_names(query):
    assert find_country(query) is None
    assert "error" in country_reference(query)
