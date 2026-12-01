"""Bounded HTTPS access to reviewed hosts. No redirects, proxies, cookies or credentials."""

import http.client
import ipaddress
import json
import socket
import ssl
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from time import monotonic
from urllib.parse import urlsplit


class SourceError(Exception):
    def __init__(self, code, retry=0):
        self.code = code
        self.retry = retry
        super().__init__(code)


def link(value, hosts):
    if (
        not isinstance(value, str)
        or len(value) > 1800
        or any(ord(c) < 33 for c in value)
        or "\\" in value
    ):
        return None
    try:
        p = urlsplit(value)
        if (
            p.scheme != "https"
            or p.hostname not in hosts
            or p.port not in (443, None)
            or p.username
            or p.password
        ):
            return None
    except ValueError:
        return None
    return p._replace(fragment="").geturl()


def retry_delay(value):
    try:
        return max(1, int(value))
    except (ValueError, TypeError):
        try:
            return max(1, int((parsedate_to_datetime(value) - datetime.now(UTC)).total_seconds()))
        except (ValueError, TypeError, OverflowError):
            return 60


def connect_public(addresses):
    deadline = monotonic() + 12
    for family, kind, protocol, _, address in addresses[:8]:
        remaining = deadline - monotonic()
        if remaining <= 0:
            break
        sock = socket.socket(family, kind, protocol)
        try:
            sock.settimeout(min(remaining, 5))
            sock.connect(address)
            sock.settimeout(12)
            return sock
        except OSError:
            sock.close()
    raise SourceError("connection")


def read_bytes(url, hosts):
    if not link(url, hosts):
        raise SourceError("address")
    p = urlsplit(url)
    try:
        addresses = socket.getaddrinfo(p.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(
            not ipaddress.ip_address(a[4][0]).is_global
            or ipaddress.ip_address(a[4][0]).is_multicast
            for a in addresses
        ):
            raise SourceError("address")
        # Connect to the checked numeric address. SNI and certificate verification use the hostname.
        conn = http.client.HTTPSConnection(p.hostname, timeout=12)
        try:
            with connect_public(addresses) as raw:
                conn.sock = ssl.create_default_context().wrap_socket(
                    raw, server_hostname=p.hostname
                )
                conn.request(
                    "GET",
                    p.path + ("?" + p.query if p.query else ""),
                    headers={
                        "Accept": "application/json, application/xml, application/rss+xml",
                        "User-Agent": "vnyatno-vacancies/1.0",
                    },
                )
                response = conn.getresponse()
                if response.status in (429, 503):
                    raise SourceError(
                        "http_" + str(response.status),
                        retry_delay(response.getheader("Retry-After")),
                    )
                if response.status != 200:
                    raise SourceError("http_" + str(response.status))
                if response.getheader("Content-Encoding", "identity") != "identity":
                    raise SourceError("encoding")
                chunks = bytearray()
                start = monotonic()
                while len(chunks) <= 4_000_000 and monotonic() - start < 25:
                    chunk = response.read1(65536)
                    if not chunk:
                        return bytes(chunks)
                    chunks.extend(chunk)
                raise SourceError("response_limit")
        finally:
            conn.close()
    except (OSError, http.client.HTTPException):
        raise SourceError("connection") from None
    except (ValueError, RecursionError):
        raise SourceError("invalid_json") from None


def fetch(url, hosts):
    try:
        return json.loads(read_bytes(url, hosts))
    except (ValueError, RecursionError):
        raise SourceError("invalid_json") from None
