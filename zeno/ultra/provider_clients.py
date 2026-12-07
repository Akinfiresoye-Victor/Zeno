"""Thread-local provider clients and keep-alive HTTP connections for Ultra."""

from __future__ import annotations

import hashlib
import http.client
import json
import logging
import threading
import time
from collections import OrderedDict
from urllib.parse import urlsplit
from typing import Any, Callable

logger = logging.getLogger("zeno.ultra.provider_clients")
_local = threading.local()
_MAX_CLIENTS_PER_THREAD = 4
_connections: dict[str, tuple[http.client.HTTPSConnection, threading.RLock]] = {}
_connections_lock = threading.Lock()
_gemini_caches: OrderedDict[tuple[str, str, str], tuple[str, float]] = OrderedDict()
_gemini_cache_lock = threading.Lock()


class ProviderConnectError(ConnectionError):
    """Raised only when a connection fails before a provider request is sent."""


def _client_cache() -> dict[tuple[str, str], Any]:
    cache = getattr(_local, "clients", None)
    if cache is None:
        cache = {}
        _local.clients = cache
    return cache


def cached_provider_client(provider: str, credential: str, create: Callable[[], Any]) -> Any:
    key = (provider, hashlib.sha256(credential.encode("utf-8")).hexdigest())
    cache = _client_cache()
    if key in cache:
        return cache[key]
    client = create()
    cache[key] = client
    while len(cache) > _MAX_CLIENTS_PER_THREAD:
        oldest = next(iter(cache))
        removed = cache.pop(oldest)
        close = getattr(removed, "close", None)
        if callable(close):
            close()
    return client


def cached_gemini_context(
    client: Any,
    model: str,
    credential: str,
    system_instruction: str,
) -> str:
    key = (
        model,
        hashlib.sha256(credential.encode("utf-8")).hexdigest(),
        hashlib.sha256(system_instruction.encode("utf-8")).hexdigest(),
    )
    now = time.monotonic()
    with _gemini_cache_lock:
        cached = _gemini_caches.get(key)
        if cached and cached[1] > now:
            _gemini_caches.move_to_end(key)
            return cached[0]
        if cached:
            _gemini_caches.pop(key, None)

    from google.genai import types
    result = client.caches.create(
        model=model,
        config=types.CreateCachedContentConfig(
            system_instruction=system_instruction,
            ttl="3600s",
        ),
    )
    name = str(getattr(result, "name", "") or "")
    if not name:
        raise RuntimeError("Gemini did not return a cached-content name.")
    with _gemini_cache_lock:
        _gemini_caches[key] = (name, now + 3300)
        _gemini_caches.move_to_end(key)
        while len(_gemini_caches) > 16:
            _gemini_caches.popitem(last=False)
    return name


def _connection_for(origin: str, host: str, port: int, timeout: float):
    with _connections_lock:
        entry = _connections.get(origin)
        if entry is None:
            entry = (
                http.client.HTTPSConnection(host, port, timeout=timeout),
                threading.RLock(),
            )
            _connections[origin] = entry
        return entry


def preconnect(endpoint: str, timeout: float = 5.0) -> None:
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("Provider preconnect requires an HTTPS endpoint.")
    origin = f"{parsed.hostname}:{parsed.port or 443}"
    connection, lock = _connection_for(origin, parsed.hostname, parsed.port or 443, timeout)
    with lock:
        connection.timeout = timeout
        if connection.sock is None:
            connection.connect()


def post_json(
    endpoint: str,
    body: bytes,
    headers: dict[str, str],
    timeout: float = 30.0,
) -> dict[str, Any]:
    parsed = urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("Provider requests require an HTTPS endpoint.")
    origin = f"{parsed.hostname}:{parsed.port or 443}"
    connection, lock = _connection_for(origin, parsed.hostname, parsed.port or 443, timeout)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    response = None
    with lock:
        try:
            connection.timeout = timeout
            if connection.sock is None:
                try:
                    connection.connect()
                except Exception as exc:
                    connection.close()
                    with _connections_lock:
                        _connections.pop(origin, None)
                    raise ProviderConnectError(str(exc)) from exc
            from zeno.ultra.timing import record_current
            record_current("model_round_trips")
            connection.request("POST", path, body=body, headers=headers)
            response = connection.getresponse()
            response_body = response.read()
            if response.status < 200 or response.status >= 300:
                message = response_body.decode("utf-8", errors="replace")
                raise RuntimeError(f"HTTP {response.status}: {message[:1000]}")
            return json.loads(response_body.decode("utf-8"))
        except Exception:
            if response is None:
                connection.close()
                with _connections_lock:
                    _connections.pop(origin, None)
            raise


def clear_thread_clients() -> None:
    """Close cached clients and connections for the current thread."""
    for client in _client_cache().values():
        close = getattr(client, "close", None)
        if callable(close):
            try:
                close()
            except Exception:
                logger.exception("Could not close a cached provider client.")
    _client_cache().clear()
    with _connections_lock:
        connections = list(_connections.values())
        _connections.clear()
    for connection, _ in connections:
        try:
            connection.close()
        except Exception:
            logger.exception("Could not close a cached provider connection.")


__all__ = [
    "ProviderConnectError",
    "cached_gemini_context",
    "cached_provider_client",
    "clear_thread_clients",
    "post_json",
    "preconnect",
]
