#!/bin/sh
# One command once CLOTHSY_API_KEY is in proto/.env: 18 real try-ons (E3) → colour/latency evaluation →
# screenshots + screen recording from the recorded real results. Uses 18 of the account's 20 credits (hard cap in experiment.mjs; no second run possible).
set -e
cd "$(dirname "$0")/.."
node scripts/experiment.mjs
python3 analysis/04_tryon_eval.py
python3 analysis/05_screens.py docs/screens --video
echo "done — see analysis/results/tryon_eval.json, runs/e3_latency.json, docs/screens/"
