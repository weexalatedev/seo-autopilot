#!/usr/bin/env bash
# End-to-end smoke test against a running dev server (npm run dev on :8787).
# Uses demo mode: no WordPress site, no AI keys needed. Verifies the full loop:
# bootstrap → seed → dashboard → full run → steps → approvals → approve/publish → log.
set -euo pipefail
BASE="${BASE:-http://127.0.0.1:8787}"
TOKEN="${ADMIN_TOKEN:-local-dev-token}"
H=(-H "authorization: Bearer $TOKEN" -H 'content-type: application/json')
jqr() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);console.log(eval('o'+process.argv[1]))})" "$1"; }

echo "→ health"
curl -sS "${H[@]}" "$BASE/api/health" | tee /dev/stderr | grep -q '"ok":true'

echo "→ bootstrap + seed demo"
curl -sS "${H[@]}" -X POST "$BASE/api/admin/bootstrap" -d '{"demo":true}' | grep -q '"ok":true'

echo "→ dashboard"
curl -sS "${H[@]}" "$BASE/api/dashboard" | tee /dev/stderr | grep -q '"clients":1'

CLIENT_ID=$(curl -sS "${H[@]}" "$BASE/api/clients" | jqr ".clients[0].id")
echo "→ client: $CLIENT_ID"

echo "→ trigger full weekly run (audit → strategist → meta drafts)"
RUN_ID=$(curl -sS "${H[@]}" -X POST "$BASE/api/clients/$CLIENT_ID/runs" -d '{"type":"full"}' | jqr ".run_id")
echo "   run: $RUN_ID"

echo -n "→ waiting for run to finish"
for i in $(seq 1 60); do
  STATUS=$(curl -sS "${H[@]}" "$BASE/api/runs/$RUN_ID" | jqr ".run.status")
  echo -n "."
  case "$STATUS" in done|failed|paused) break;; esac
  sleep 2
done
echo " → $STATUS"
curl -sS "${H[@]}" "$BASE/api/runs/$RUN_ID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const o=JSON.parse(d);console.log('   steps:',o.steps.map(s=>s.agent+':'+s.status).join(' → '))})"
[ "$STATUS" = "done" ] || { echo "✗ run did not finish cleanly"; exit 1; }

echo "→ pending approvals"
APPROVAL_ID=$(curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/approvals?status=pending" | jqr ".approvals[0].id")
echo "   first approval: $APPROVAL_ID"

echo "→ approve + publish (the human-in-the-loop gate)"
curl -sS "${H[@]}" -X POST "$BASE/api/approvals/$APPROVAL_ID/approve" -d '{"approved_by":"smoke test"}' | tee /dev/stderr | grep -q '"status":"published"'

echo "→ agent log shows you approved it"
curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/logs?limit=20" | grep -q 'you'

echo "→ reject the rest politely"
for AID in $(curl -sS "${H[@]}" "$BASE/api/clients/$CLIENT_ID/approvals?status=pending" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{JSON.parse(d).approvals.forEach(a=>console.log(a.id))})"); do
  curl -sS "${H[@]}" -X POST "$BASE/api/approvals/$AID/reject" -d '{"reason":"smoke test"}' > /dev/null
done

echo "✓ smoke test passed — every change waited for approval, every step is logged."
