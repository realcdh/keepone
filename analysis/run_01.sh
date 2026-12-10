#!/bin/sh
# E1 full run: stream 3.48 GB gzip, nothing raw saved
cd "$(dirname "$0")"
curl -s "https://mcauleylab.ucsd.edu/public_datasets/data/amazon_v2/categoryFiles/Clothing_Shoes_and_Jewelry.json.gz" | gzip -dc | python3 01_bracketing.py results/bracketing.json > results/bracketing.log 2>&1
