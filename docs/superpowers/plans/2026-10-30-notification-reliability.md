# Notification Reliability Implementation Plan

> **For agentic workers:** Use inline backend execution and parallel native/UI implementation with disjoint files.

**Goal:** Restore daily browser and Android reminders and add a distinct Android sound using free scheduling.

**Architecture:** Secure GitHub heartbeat invokes idempotent browser dispatch; native Android runs daily alarms with restored lifecycle and recurrence semantics.

**Tech Stack:** FastAPI, SQLite/Turso, Python, GitHub Actions, React/Capacitor 7, Java.

**Spec:** docs/superpowers/specs/2026-10-30-notification-reliability-design.md

## Global Constraints
- Free scheduler, no new paid service; GitHub best-effort five-minute delivery clearly stated.
- No mass test messages or hidden permission changes. Native sound requires new APK, browser uses system sound.
- Preserve user attendance and existing web/native subscription compatibility.

## Review Focus
- Repeated/overlapping cron runs and partial failures cannot duplicate successful endpoint deliveries.
- Invalid schedule, failed scheduling, logout/account change and offline resume must not produce false success or leak alarms.
- Native recurring alarms retain wakeup/idle support after first delivery.
- Existing Android channel cannot be overwritten; sound migration needs versioned channel.
- Backend scheduler cannot be publicly triggered or send all old reminders after downtime.

### Task 1: Backend + scheduler
- [ ] Reproduce failure/retry/native-marker/preference-reset issues with isolated tests and observe RED.
- [ ] Add delivery schema, validated preferences, secure bounded dispatch, heartbeat and browser status.
- [ ] Add free GitHub heartbeat workflow and callable script with no secret exposure.
- [ ] Verify full backend tests and runtime-copy consistency.

### Task 2: Native + settings
- [ ] Write failing tests for schedule construction, owned cancellation/errors and recurrence patch.
- [ ] Add validated native scheduler, startup/resume and logout lifecycle, permission status, packaged sound and reproducible plugin patch.
- [ ] Update reminder settings diagnostics and truthful native/browser wording.
- [ ] Run helper tests, lint, both frontend builds, Capacitor sync and Android build.

### Task 3: End-to-end review
- [ ] Exercise real scheduled browser transport with a local isolated subscriber, including due-time, failure and retry.
- [ ] Review changes and report exact test evidence, scheduler setup and device limitations.
