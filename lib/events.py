"""Change feed for the panel's live view (server-sent events).

The proxy publishes an event whenever something the panel shows changes: a new request
("traffic"), rules or settings saved by the panel, the MCP server or a hand edit ("config",
"settings"), a call paused or released at a breakpoint ("paused"). Each browser tab waits on
the feed from its own panel thread. Thread-safe: publishers run on mitmproxy's event loop and
on panel threads.
"""

import collections
import threading
import time

KEEP_EVENTS = 500


class EventHub:
    def __init__(self, keep=KEEP_EVENTS):
        self._cond = threading.Condition()
        self._events = collections.deque(maxlen=keep)
        self._seq = 0

    @property
    def latest(self):
        with self._cond:
            return self._seq

    def publish(self, kind, **data):
        """Add one event; returns its sequence number."""
        with self._cond:
            self._seq += 1
            self._events.append({"seq": self._seq, "kind": kind, "ts": time.time(), **data})
            self._cond.notify_all()
            return self._seq

    def wait(self, after, timeout):
        """Events newer than `after`, waiting up to `timeout` seconds for the first one ([] on timeout)."""
        with self._cond:
            self._cond.wait_for(lambda: self._seq > after, timeout)
            return [event for event in self._events if event["seq"] > after]
