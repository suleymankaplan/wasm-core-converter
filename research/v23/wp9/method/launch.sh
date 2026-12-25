set -e
export OMP_THREAD_LIMIT=1
export SHARDS=3
for i in 0 1 2; do
 mkdir "shard$i"
 SHARD=$i node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/external_validation/compare_v23.mjs --data-dir "$HOME/Documents/GitHub/wasm-core-converter/benchmarks/external/external_institutional_v2_2" --out-dir "shard$i" >"shard$i/run.log" 2>&1 &
done
wait
wc -l shard*/counts.jsonl; tail -n 4 shard*/run.log
