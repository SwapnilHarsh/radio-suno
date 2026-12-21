"""Backend API tests. Run with: npm test (or npm run test:backend)"""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from app import COOKIE, MAX_FIELD_LEN, _song_from, create_app

# Shared with the frontend tests: the API responses both sides agree on.
CONTRACT = json.loads((Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "ratings_api.json").read_text())
SONG = CONTRACT["song"]


class RatingsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.app = create_app(Path(self.tmp.name) / "test.db")

    def tearDown(self):
        self.tmp.cleanup()

    def listener(self):
        return self.app.test_client()       # each client has its own cookie jar = its own listener

    def rate(self, client, rating, song=SONG):
        return client.post("/api/ratings", json={**song, "rating": rating})

    def test_new_song_has_zero_counts_and_sets_cookie(self):
        c = self.listener()
        r = c.get("/api/ratings", query_string=SONG)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), {"up": 0, "down": 0, "mine": None})
        self.assertIsNotNone(c.get_cookie(COOKIE))

    def test_rate_once_then_rejected(self):
        c = self.listener()
        r = self.rate(c, "up")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.get_json(), {"up": 1, "down": 0, "mine": "up"})

        for again in ("up", "down"):
            r = self.rate(c, again)
            self.assertEqual(r.status_code, 409)
            self.assertEqual(r.get_json()["up"], 1)
            self.assertEqual(r.get_json()["down"], 0)
            self.assertEqual(r.get_json()["mine"], "up")

    def test_totals_across_listeners(self):
        for rating in ("up", "up", "down"):
            self.assertEqual(self.rate(self.listener(), rating).status_code, 201)
        r = self.listener().get("/api/ratings", query_string=SONG)
        self.assertEqual(r.get_json(), {"up": 2, "down": 1, "mine": None})

    def test_song_matching_ignores_case_and_whitespace(self):
        c = self.listener()
        self.rate(c, "down")
        r = self.rate(c, "up", {"artist": " dexys ", "title": "Come  On   EILEEN"})
        self.assertEqual(r.status_code, 409)

    def test_same_listener_can_rate_different_songs(self):
        c = self.listener()
        self.assertEqual(self.rate(c, "up").status_code, 201)
        self.assertEqual(self.rate(c, "up", {"artist": "Sting", "title": "Fragile"}).status_code, 201)

    def test_invalid_input(self):
        c = self.listener()
        self.assertEqual(self.rate(c, "meh").status_code, 400)
        self.assertEqual(c.post("/api/ratings", json={"rating": "up"}).status_code, 400)
        self.assertEqual(c.get("/api/ratings").status_code, 400)

    def test_forged_cookie_is_replaced(self):
        c = self.listener()
        c.set_cookie(COOKIE, "not-a-uuid")
        c.get("/api/ratings", query_string=SONG)
        self.assertNotEqual(c.get_cookie(COOKIE).value, "not-a-uuid")

    def test_returning_listener_keeps_cookie(self):
        c = self.listener()
        c.get("/api/ratings", query_string=SONG)
        first = c.get_cookie(COOKIE).value
        r = c.get("/api/ratings", query_string=SONG)
        self.assertNotIn("Set-Cookie", r.headers)     # not re-issued
        self.assertEqual(c.get_cookie(COOKIE).value, first)

    def test_cookie_is_httponly_and_samesite_lax(self):
        r = self.listener().get("/api/ratings", query_string=SONG)
        header = r.headers["Set-Cookie"]
        self.assertIn("HttpOnly", header)
        self.assertIn("SameSite=Lax", header)

    def test_409_reports_own_vote_and_current_totals(self):
        me = self.listener()
        self.rate(me, "down")
        for rating in ("up", "up"):
            self.rate(self.listener(), rating)
        r = self.rate(me, "up")
        self.assertEqual(r.status_code, 409)
        body = r.get_json()
        self.assertEqual((body["up"], body["down"], body["mine"]), (2, 1, "down"))

    def test_health(self):
        r = self.listener().get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()["ok"])

    def test_schema_reapplied_without_losing_data(self):
        self.rate(self.listener(), "up")
        again = create_app(self.app.config["DB_PATH"])    # same DB file, schema runs again
        r = again.test_client().get("/api/ratings", query_string=SONG)
        self.assertEqual(r.get_json()["up"], 1)


class ContractTest(unittest.TestCase):
    """The real API must return exactly the responses in tests/fixtures/ratings_api.json,
    which the frontend tests use as fake server replies."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.client = create_app(Path(self.tmp.name) / "test.db").test_client()

    def tearDown(self):
        self.tmp.cleanup()

    def check(self, response, name):
        expected = CONTRACT[name]
        self.assertEqual(response.status_code, expected["status"], name)
        self.assertEqual(response.get_json(), expected["body"], name)

    def test_rating_flow(self):
        c = self.client
        self.check(c.get("/api/ratings", query_string=SONG), "get_unrated")
        self.check(c.post("/api/ratings", json={**SONG, "rating": "up"}), "post_created")
        self.check(c.get("/api/ratings", query_string=SONG), "get_rated")
        self.check(c.post("/api/ratings", json={**SONG, "rating": "down"}), "post_already_rated")

    def test_invalid_requests(self):
        self.check(self.client.post("/api/ratings", json={**SONG, "rating": "meh"}), "post_invalid")
        self.check(self.client.get("/api/ratings"), "get_invalid")


class SongFromTest(unittest.TestCase):
    """Validation and normalization of {artist, title} into a matching key."""

    def test_key_ignores_case_and_whitespace(self):
        a = _song_from({"artist": "Dexys", "title": "Come On Eileen"})
        b = _song_from({"artist": "  DEXYS ", "title": "come\ton\n  eileen"})
        self.assertEqual(a[2], b[2])
        self.assertEqual(b[:2], ("DEXYS", "come\ton\n  eileen"))    # display values only trimmed

    def test_different_songs_get_different_keys(self):
        # The separator keeps "A B" + "C" distinct from "A" + "B C".
        self.assertNotEqual(_song_from({"artist": "A B", "title": "C"})[2],
                            _song_from({"artist": "A", "title": "B C"})[2])

    def test_missing_or_blank_fields_rejected(self):
        for src in ({}, {"artist": "X"}, {"title": "Y"}, {"artist": "  ", "title": "Y"},
                    {"artist": None, "title": "Y"}):
            self.assertIsNone(_song_from(src), src)

    def test_length_limit(self):
        ok, too_long = "a" * MAX_FIELD_LEN, "a" * (MAX_FIELD_LEN + 1)
        self.assertIsNotNone(_song_from({"artist": ok, "title": ok}))
        self.assertIsNone(_song_from({"artist": too_long, "title": "Y"}))
        self.assertIsNone(_song_from({"artist": "X", "title": too_long}))

    def test_non_string_values_are_coerced_to_text(self):
        self.assertEqual(_song_from({"artist": 808, "title": "State"})[:2], ("808", "State"))


class SchemaTest(unittest.TestCase):
    """The database itself enforces the rating rules, independent of the Flask code."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        path = Path(self.tmp.name) / "test.db"
        create_app(path)                                  # applies schema.sql
        self.db = sqlite3.connect(path)
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.execute("INSERT INTO songs (song_key, artist, title) VALUES ('k', 'A', 'T')")

    def tearDown(self):
        self.db.close()
        self.tmp.cleanup()

    def insert_rating(self, listener, rating, song_id=1):
        self.db.execute("INSERT INTO ratings (song_id, listener_id, rating) VALUES (?, ?, ?)",
                        (song_id, listener, rating))

    def test_rating_must_be_plus_or_minus_one(self):
        for bad in (0, 2, -2):
            with self.assertRaises(sqlite3.IntegrityError):
                self.insert_rating("l1", bad)

    def test_one_rating_per_listener_per_song(self):
        self.insert_rating("l1", 1)
        self.insert_rating("l2", -1)                      # another listener is fine
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_rating("l1", -1)

    def test_song_key_unique(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO songs (song_key, artist, title) VALUES ('k', 'B', 'U')")

    def test_rating_requires_existing_song(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert_rating("l1", 1, song_id=999)

    def test_deleting_song_deletes_its_ratings(self):
        self.insert_rating("l1", 1)
        self.db.execute("DELETE FROM songs WHERE id = 1")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM ratings").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
