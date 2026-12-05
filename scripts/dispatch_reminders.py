"""Call the production reminder heartbeat without exposing its credential."""
import json
import os
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
from urllib.request import Request, urlopen

DEFAULT_URL = 'https://apy-i1s1.vercel.app/api/notifications/cron'


def dispatch(url, secret, *, dry_run=False, sleep=time.sleep):
    parsed = urlsplit(url)
    if parsed.scheme != 'https' and not (parsed.scheme == 'http' and parsed.hostname in ('127.0.0.1', 'localhost', '::1')):
        raise ValueError('Reminder endpoint must use HTTPS or local development loopback.')
    if not secret:
        raise ValueError('Configure APY_REMINDER_CRON_SECRET before running reminder dispatch.')
    query = dict(parse_qsl(parsed.query))
    query['dry_run'] = 'true' if dry_run else 'false'
    url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(query), ''))
    request = Request(url, headers={'Authorization': f'Bearer {secret}', 'Accept': 'application/json'}, method='GET')
    reason = 'unavailable'
    for attempt in range(3):
        try:
            with urlopen(request, timeout=35) as response:
                result = json.load(response)
            execution = result.get('execution', {})
            if not execution or execution.get('error') or execution.get('failed', 0) or execution.get('deferred', 0):
                reason = 'one or more reminder deliveries failed'
            else:
                return execution
        except HTTPError as error:
            reason = f'HTTP {error.code}'
            if error.code in (400, 401, 403, 404):
                raise RuntimeError(f'Reminder dispatch rejected ({reason}); check endpoint and scheduler configuration.') from None
        except (URLError, TimeoutError, json.JSONDecodeError):
            reason = 'endpoint unavailable or returned invalid data'
        if attempt < 2:
            sleep(2 ** (attempt + 1))
    raise RuntimeError(f'Reminder dispatch failed after three attempts: {reason}.')


def main():
    try:
        result = dispatch(os.environ.get('APY_REMINDER_CRON_URL', DEFAULT_URL),
                          os.environ.get('APY_REMINDER_CRON_SECRET', ''),
                          dry_run=os.environ.get('APY_REMINDER_DRY_RUN', 'false').lower() == 'true')
        # Only known, non-sensitive counters enter public workflow logs.
        keys = ('dry_run', 'matched_reminders', 'notifications_sent', 'failed', 'already_sent', 'native_skipped', 'in_progress', 'deferred')
        print(json.dumps({key: result.get(key, 0) for key in keys}))
        return 0
    except (ValueError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
