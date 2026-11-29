import unittest
from urllib.parse import urlencode

from app.core.telegram import InvalidInitData, verify_init_data

# Fixed vector generated with Node's crypto.createHmac independently of the validator.
TOKEN = "fixture-only"
NOW = 1700000000
HASH = "2bf1d6a5be684dbfcc1d8f5484294c51faf264b550bf66620e1d316d775501fd"
SIGNED = urlencode(
    [
        ("user", '{"id":42,"first_name":"Тест"}'),
        ("hash", HASH),
        ("query_id", "A+B"),
        ("signature", "abc-_"),
        ("auth_date", str(NOW)),
    ]
)


class TelegramTests(unittest.TestCase):
    def test_valid_unordered_encoded_fields(self):
        verify_init_data(SIGNED, TOKEN, now=NOW, ttl=60)

    def test_ttl_boundary(self):
        verify_init_data(SIGNED, TOKEN, now=NOW + 60, ttl=60)

    def test_expired(self):
        with self.assertRaises(InvalidInitData):
            verify_init_data(SIGNED, TOKEN, now=NOW + 61, ttl=60)

    def test_future(self):
        with self.assertRaises(InvalidInitData):
            verify_init_data(SIGNED, TOKEN, now=NOW - 1, ttl=60)

    def test_tampered_ambiguous_or_malformed(self):
        for raw in (
            SIGNED.replace("A%2BB", "A+B"),
            SIGNED.replace("abc-_", "abc"),
            SIGNED + "&auth_date=1700000000",
            SIGNED + "&hash=" + HASH,
            SIGNED.replace("%22", "%FF", 1),
            "hash=é",
            "%xx=1",
            "hash=",
            "",
        ):
            with self.subTest(raw=raw), self.assertRaises(InvalidInitData):
                verify_init_data(raw, TOKEN, now=NOW, ttl=60)

    def test_wrong_bot(self):
        with self.assertRaises(InvalidInitData):
            verify_init_data(SIGNED, "another-fixture", now=NOW, ttl=60)
