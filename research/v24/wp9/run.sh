set -e
export OMP_THREAD_LIMIT=1 SHARDS=3
for i in 0 1 2; do
 mkdir ../evidence/shard$i
 SHARD=$i node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/external_validation/compare_v24.mjs --data-dir "$HOME/Documents/GitHub/wasm-core-converter/benchmarks/external/external_institutional_v2_2" --out-dir "../evidence/shard$i" >../run$i.log 2>&1 &
 sleep 3
done
wait
wc -l ../evidence/shard*/counts.jsonl; tail -n 3 ../run*.log
