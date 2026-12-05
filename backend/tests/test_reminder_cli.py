import importlib.util
import json
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest


def load_cli():
    path = Path(__file__).resolve().parents[2] / 'scripts' / 'dispatch_reminders.py'
    spec = importlib.util.spec_from_file_location('reminder_cli', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def endpoint():
    received = []
    responses = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            received.append((self.path, self.headers.get('Authorization')))
            status, body = responses.pop(0)
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f'http://127.0.0.1:{server.server_port}/api/notifications/cron', received, responses
    server.shutdown()
    server.server_close()
    thread.join()


def test_cli_hits_real_endpoint_with_auth_and_dry_run(endpoint):
    url, received, responses = endpoint
    responses.append((200, {'status': 'success', 'execution': {'notifications_sent': 0, 'failed': 0, 'dry_run': True}}))
    result = load_cli().dispatch(url, 'isolated-secret', dry_run=True)
    assert result['failed'] == 0
    assert received == [('/api/notifications/cron?dry_run=true', 'Bearer isolated-secret')]


def test_cli_retries_transient_failures_and_partial_delivery(endpoint):
    url, received, responses = endpoint
    responses.extend([(503, {}), (200, {'execution': {'failed': 1}}),
                      (200, {'execution': {'failed': 0, 'notifications_sent': 1}})])
    result = load_cli().dispatch(url, 'isolated-secret', sleep=lambda _: None)
    assert result['notifications_sent'] == 1
    assert len(received) == 3


def test_cli_auth_failure_is_not_retried_and_does_not_expose_secret(endpoint):
    url, received, responses = endpoint
    responses.append((401, {'detail': 'unauthorized'}))
    with pytest.raises(RuntimeError) as error:
        load_cli().dispatch(url, 'isolated-secret', sleep=lambda _: None)
    assert 'isolated-secret' not in str(error.value)
    assert len(received) == 1


def test_cli_bounds_retries_and_rejects_unencrypted_remote_url(endpoint):
    url, received, responses = endpoint
    responses.extend([(503, {})] * 3)
    cli = load_cli()
    with pytest.raises(RuntimeError):
        cli.dispatch(url, 'isolated-secret', sleep=lambda _: None)
    assert len(received) == 3
    with pytest.raises(ValueError):
        cli.dispatch('http://example.test/api/notifications/cron', 'isolated-secret')
