#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../firebase"
export PYTHONDONTWRITEBYTECODE=1
firebase emulators:exec --project demo-eds-staging --only auth,firestore \
  'node --test ../tests/ride.emulator.cjs && python ../tests/booking_emulator.py'
