#!/bin/zsh
# Plays a short conversation against the agent: quick-chat.sh [--live] "turn 1" "turn 2" ...
# Default: the local working tree (--local .). With --live: the live version.
cd "$(dirname "$0")/../agent"
LOCAL=(--local .); [ "$1" = "--live" ] && { LOCAL=(); shift; }
T=""
for m in "$@"; do
  if [ -n "$T" ]; then OUT=$(apollo --json --no-input chat "$m" $LOCAL --thread "$T" 2>&1); else OUT=$(apollo --json --no-input chat "$m" $LOCAL 2>&1); fi
  T=$(print -r -- "$OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).data.thread_id)}catch{}})')
  print -r -- "> $m"
  print -r -- "$OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.success?("  "+j.data.message.text.replace(/\n+/g," ")):("  ERR: "+JSON.stringify(j.error).slice(0,250)))}catch{console.log("  RAW: "+s.slice(0,250))}})'
done
echo "thread: $T"
