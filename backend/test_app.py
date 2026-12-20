"""Backend API tests. Run with: npm test"""
import tempfile
import unittest
from pathlib import Path

from app import COOKIE, create_app

SONG = {"artist": "Dexys", "title": "Come On Eileen"}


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


if __name__ == "__main__":
    unittest.main()
