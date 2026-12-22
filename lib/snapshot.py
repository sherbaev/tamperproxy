"""Plain-JSON copies of mitmproxy requests/responses for the panel (inspect + breakpoints).

Taken on the proxy's event loop, so the panel thread never touches a live flow.
"""

from urllib.parse import urlsplit

TEXT_HINTS = ("json", "text", "xml", "html", "javascript", "x-www-form-urlencoded", "graphql")


def _is_text(content_type, data):
    if any(hint in content_type.lower() for hint in TEXT_HINTS):
        return True
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def message(msg, max_body):
    """Headers (order and repeats kept) + decoded body; binary or oversized bodies are summarised."""
    if msg is None:
        return None
    data = msg.get_content(strict=False) or b""
    content_type = msg.headers.get("content-type", "")
    is_text = _is_text(content_type, data)
    return {
        "headers": [[name, value] for name, value in msg.headers.items(multi=True)],
        "body": data[:max_body].decode("utf-8", errors="replace") if is_text else None,
        "binary": not is_text,
        "truncated": is_text and len(data) > max_body,
        "size": len(data),
        "content_type": content_type,
    }


def request(flow, max_body):
    req = flow.request
    return {
        **message(req, max_body),
        "method": req.method,
        "url": req.pretty_url,
        "host": req.pretty_host,
        "path": urlsplit(req.pretty_url).path,
    }


def response(flow, max_body):
    if flow.response is None:
        return None
    return {**message(flow.response, max_body), "status": flow.response.status_code, "reason": flow.response.reason}


def _address(conn):
    """"host:port" of a connection end, or None when it never connected (Map Local answers locally)."""
    peer = getattr(conn, "peername", None)
    return f"{peer[0]}:{peer[1]}" if peer else None


def _tls(conn):
    """"TLSv1.3 (TLS_AES_128_GCM_SHA256)"-style text, or None for plain HTTP."""
    version = getattr(conn, "tls_version", None)
    if not version:
        return None
    cipher = getattr(conn, "cipher", None)
    return f"{version} ({cipher})" if cipher else version


def raw_size(msg):
    """Bytes on the wire for the body (still encoded, e.g. gzip), like Charles' Size column."""
    return len(msg.raw_content or b"") if msg is not None else 0


def overview(flow):
    """What Charles' Overview tab lists: protocol, TLS, addresses and the timing of each phase (epoch seconds)."""
    req, res = flow.request, flow.response
    server = flow.server_conn
    alpn = getattr(flow.client_conn, "alpn", None)
    return {
        "protocol": req.http_version,
        "tls": _tls(flow.client_conn),
        "alpn": alpn.decode(errors="replace") if isinstance(alpn, bytes) else alpn,
        "client_address": _address(flow.client_conn),
        "remote_address": _address(server),
        "timing": {
            "request_start": req.timestamp_start,
            "request_end": req.timestamp_end,
            "response_start": res.timestamp_start if res else None,
            "response_end": res.timestamp_end if res else None,
            "connect_start": getattr(server, "timestamp_start", None),
            "tcp_setup": getattr(server, "timestamp_tcp_setup", None),
            "tls_setup": getattr(server, "timestamp_tls_setup", None),
        },
        "request_header_size": len(bytes(req.headers)),
        "response_header_size": len(bytes(res.headers)) if res else 0,
    }
